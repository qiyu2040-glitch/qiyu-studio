import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { analyzeComfyApiWorkflow } from './customWorkflowStore.js';

const media =
  /^\/(?:media|exports)\/[^/\\?]+[.](png|jpeg|jpg|webp|avif|gif|mp4|webm|mov|mkv|m4v|mp3|wav|flac|ogg|m4a|aac)(?:\?.*)?$/i;
const clean = (v, convert = (x) => x) =>
  JSON.parse(
    JSON.stringify(v, (k, x) => {
      if (
        /^(?:api[_-]?key|auth(?:orization)?|access[_-]?token|password|secret|cookie|__proto__|constructor|prototype)$/i.test(
          k,
        )
      )
        return;
      return typeof x === 'string' ? convert(x) : x;
    }),
  );
function bundle(a, w, brief, tags) {
  const project = a.db.project,
    urls = new Set(),
    presets = new Set(),
    recipes = {},
    workflows = [],
    missing = [];
  const visit = (x) => {
    if (media.test(x)) urls.add(x);
    if (/^custom:cwf-[\w-]+$/.test(x)) presets.add(x);
    return x;
  };
  clean(project, visit);
  const name = project.projectName;
  const unique = name && !(a.db.otherProjects || []).some((x) => x.projectName === name);
  const assets = a.db.assets.filter(
    (x) =>
      x.projectId === a.currentProjectId() ||
      (!x.projectId && unique && x.projectName === name) ||
      (!x.projectId && urls.has(x.url)),
  );
  const jobIds = new Set(assets.map(x=>x.recipeId));
  const nodes = [...(project.nodes||[]),...(project.canvases||[]).flatMap(c=>c.nodes||[])];
  for(const node of nodes)for(const version of node.versions||[])jobIds.add(version.job);
  for (const job of jobIds) {
    if (typeof job!=='string'||!/^job-[\w-]+$/.test(job)) continue;
    try {
      recipes[job] = JSON.parse(fs.readFileSync(path.join(a.dataDir, 'recipes', job + '.json'), 'utf8'));
    } catch {
      missing.push(job);
    }
  }
  clean([assets, recipes], visit);
  for (const id of presets) {
    const wf = w.getByIdOrPreset(id);
    if (wf) workflows.push(wf);
    else missing.push(id);
  }
  clean(workflows, visit);
  const files = [],
    links = [];
  for (const url of urls) {
    const file = a.resolveMediaPath(url);
    if (file && fs.existsSync(file) && fs.lstatSync(file).isFile()) {
      files.push(file);
      links.push(url);
    } else missing.push(url);
  }
  const data = clean({
    format: 'qiyu-project-2',
    project,
    assets,
    workflows,
    recipes,
    links,
    brief,
    tags: Object.fromEntries(assets.map((x) => [x.id, tags?.[x.id]])),
    missing,
  });
  return { data, files };
}
function restore(a, w, tmp) {
  const m = JSON.parse(fs.readFileSync(path.join(tmp, 'project.json'), 'utf8'));
  if (
    m.format !== 'qiyu-project-2' ||
    !Array.isArray(m.project?.canvases) ||
    !m.project.canvases.length ||
    !m.project.canvases.every(
      (c) =>
        c &&
        Array.isArray(c.nodes) &&
        Array.isArray(c.edges) &&
        c.nodes.every((n) => n && typeof n.id === 'string'),
    ) ||
    !Array.isArray(m.assets) ||
    !Array.isArray(m.workflows) ||
    !Array.isArray(m.links)
  )
    throw Error('不是有效的弃淤画布项目包');
  const id = randomUUID(),
    map = new Map(),
    made = [],
    old = w.workflows,
    previous = a.db;
  const replace = (x) => map.get(x) ?? x;
  for (const wf of m.workflows) analyzeComfyApiWorkflow(wf.promptGraph);
  const importedTags = {};
  const nodes = m.project.canvases.flatMap((c) => c.nodes);
  for (const n of nodes) {
    if (!n.id || map.has(n.id)) throw Error('画布节点编号重复或为空');
    map.set(n.id, 'node-' + randomUUID());
  }
  for (const c of m.project.canvases) map.set(c.id, 'canvas-' + randomUUID());
  for (const asset of m.assets) {
    const next = 'asset-' + randomUUID();
    map.set(asset.id, next);
    if (m.tags?.[asset.id]) importedTags[next] = m.tags[asset.id];
  }
  for (const key of Object.keys(m.recipes))
    if (/^job-[\w-]+$/.test(key)) map.set(key, 'job-' + randomUUID());
    else throw Error('无效的生成记录');
  try {
    m.links.forEach((url, i) => {
      const ext = media.exec(url)?.[1];
      if (!ext) throw Error('不支持的媒体');
      const name = randomUUID() + '.' + ext,
        target = path.join(a.mediaDir, name);
      fs.copyFileSync(path.join(tmp, 'media', String(i)), target, fs.constants.COPYFILE_EXCL);
      made.push(target);
      map.set(url, '/media/' + name);
    });
    for (const wf of m.workflows) {
      const saved = w.upsert({
        ...clean(wf, replace),
        id: undefined,
        sourceRemotePath: '',
        sourceModelKey: '',
        label: wf.label + ' · 迁移',
      });
      map.set('custom:' + wf.id, saved.presetId);
    }
    fs.mkdirSync(path.join(a.dataDir, 'recipes'), { recursive: true });
    for (const [key, recipe] of Object.entries(m.recipes)) {
      const file = path.join(a.dataDir, 'recipes', map.get(key) + '.json');
      if (recipe.spec) recipe.spec.projectId = id;
      fs.writeFileSync(file, JSON.stringify(clean(recipe, replace)), { flag: 'wx' });
      made.push(file);
    }
    const project = {
      ...clean(m.project, replace),
      projectId: id,
      projectName: String(m.project.projectName || '项目') + ' · 导入',
      updatedAt: new Date().toISOString(),
    };
    for (const n of [...project.canvases.flatMap((c) => c.nodes), ...(project.nodes || [])]) {
      if (n.advanced?.workflowValues)
        n.advanced.workflowValues = Object.fromEntries(
          Object.entries(n.advanced.workflowValues).map(([k, v]) => [replace(k), v]),
        );
      if (n.fixedInputs)
        n.fixedInputs = Object.fromEntries(Object.entries(n.fixedInputs).map(([k, v]) => [replace(k), v]));
      n.activeJobId = null;
      n.renderStartedAt = null;
      if (n.status === 'running' || n.status === 'queued') {
        n.status = 'idle';
        n.progress = 0;
        n.statusMessage = '已迁移，未提交任务';
      }
    }
    const items = clean(m.assets, replace).map((x) => ({ ...x, projectId: id, projectName: project.projectName }));
    a.db = {
      ...a.db,
      assets: [...items, ...a.db.assets],
      otherProjects: [project, ...(a.db.otherProjects || [])],
    };
    w.saveDisk(true);
    a.save();
    return {
      id,
      name: project.projectName,
      count: items.length,
      brief: String(m.brief || ''),
      tags: importedTags,
      missing: m.missing || [],
    };
  } catch (e) {
    a.db = previous;
    for (const file of made) fs.rmSync(file, { force: true });
    w.workflows = old;
    w.saveDisk();
    throw e;
  }
}
export function projects(app, post, upload, a, w, python) {
  const downloads = new Map();
  post('pack', async ({ id, brief, tags }) => {
    if (!a.db.project || id !== a.currentProjectId()) throw Error('请先保存当前项目');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-out-')),
      zip = path.join(tmp, 'project.zip'),
      key = randomUUID();
    const clear = () => {
      downloads.delete(key);
      fs.rm(tmp, { recursive: true, force: true }, () => {});
    };
    try {
      const { data, files } = bundle(a, w, brief, tags);
      fs.writeFileSync(path.join(tmp, 'project.json'), JSON.stringify(data));
      fs.writeFileSync(path.join(tmp, 'files.json'), JSON.stringify(files));
      await python('export', tmp, zip);
      if (fs.statSync(zip).size > 2 * 1024 ** 3) throw Error('项目包超过当前 2 GB 导入限制');
      downloads.set(key, { zip, clear });
      setTimeout(clear, 1800000).unref();
      return { key, missing: data.missing, count: files.length };
    } catch (e) {
      clear();
      throw e;
    }
  });
  app.get('/api/v2/download/:key', (req, res) => {
    const item = downloads.get(req.params.key);
    if (!item) return res.sendStatus(404);
    res.download(item.zip, 'Qiyu-project.zip', item.clear);
  });
  upload('unpack', async (_, file) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-in-'));
    try {
      await python('import', tmp, file);
      return restore(a, w, tmp);
    } finally {
      fs.rm(tmp, { recursive: true, force: true }, () => {});
    }
  });
}
