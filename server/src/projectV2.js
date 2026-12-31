import {assetParameters,parseRecipe,toRecipe} from './projectRecipe.js'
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
// Recipe references are structural. A prompt, shot ID or widget can legitimately equal a node ID.
function remapRecipe(input, replace) {
  const project=clean(input);
  project.activeCanvasId=replace(project.activeCanvasId);
  for(const c of project.canvases) {
    c.id=replace(c.id);
    const groups=new Map();
    for(const g of c.groups){
      const id='group-'+randomUUID();
      groups.set(g.id,id);
      g.id=id;
      g.nodeIds=g.nodeIds.map(replace);
    }
    for(const e of c.edges){
      e.id='edge-'+randomUUID();
      e.sourceId=replace(e.sourceId);
      e.targetId=replace(e.targetId);
    }
    for(const n of c.nodes) {
      n.id=replace(n.id);
      if(n.groupId)n.groupId=groups.get(n.groupId);
      if(n.modelPreset)n.modelPreset=replace(n.modelPreset);
      if(n.scriptOwner)n.scriptOwner=replace(n.scriptOwner);
      if(n.shotLink?.script)n.shotLink.script=replace(n.shotLink.script);
      if(n.scriptData?.videoPreset)n.scriptData.videoPreset=replace(n.scriptData.videoPreset);
      for(const shot of n.scriptData?.shots||[])if(shot.render?.model)shot.render.model=replace(shot.render.model);
    }
  }
  const active=project.canvases.find(c=>c.id===project.activeCanvasId);
  return {...project,nodes:active.nodes,edges:active.edges,groups:active.groups};
}
function restore(a, w, tmp, lightweight) {
  const m = lightweight || JSON.parse(fs.readFileSync(path.join(tmp, 'project.json'), 'utf8'));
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
      const baseName = `${wf.label} · 迁移`;
      const safeLabel = typeof w.uniqueLabel === 'function' ? w.uniqueLabel(baseName) : baseName;
      const saved = w.upsert({
        ...(lightweight ? clean(wf) : clean(wf, replace)),
        id: undefined,
        sourceRemotePath: '',
        sourceModelKey: '',
        label: safeLabel,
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
    const baseProjName = String(m.project?.projectName || '项目').trim() || '项目';
    const existingProjNames = new Set(
      [a.db.project, ...(a.db.otherProjects || [])]
        .filter(Boolean)
        .map((p) => String(p.projectName || '').trim().toLowerCase()),
    );
    let finalProjName = m.customProjectName
      ? String(m.customProjectName).trim().slice(0, 80)
      : `${baseProjName} · 导入`;
    if (existingProjNames.has(finalProjName.toLowerCase())) {
      for (let i = 2; i < 999; i++) {
        const cand = `${baseProjName.slice(0, 66)} · 导入 ${i}`;
        if (!existingProjNames.has(cand.toLowerCase())) {
          finalProjName = cand;
          break;
        }
      }
    }
    const project = {
      ...(lightweight ? remapRecipe(m.project, replace) : clean(m.project, replace)),
      projectId: id,
      projectName: finalProjName,
      updatedAt: new Date().toISOString(),
    };
    for (const n of new Set([...project.canvases.flatMap((c) => c.nodes), ...(project.nodes || [])])) {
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
  post('asset-parameters',({ids})=>assetParameters(a,ids,w))
  post('recipe-export', async ({id})=>{
    const data=toRecipe(a,w,id);
    if(app.locals.runtimeManifest)data.environments=await Promise.all(data.workflows.map(wf=>app.locals.runtimeManifest(wf)))
    return data
  })
  post('recipe-import',({recipe,confirm,projectName})=>{
    const portable=parseRecipe(recipe)
    const conflicts=portable.workflows
      .filter((wf)=>w.workflows.some((x)=>x.id===wf.id||x.label.trim().toLowerCase()===String(wf.label||'').trim().toLowerCase()))
      .map((wf)=>wf.label);
    if(confirm!==true)return {
      name:portable.project.projectName,
      pages:portable.project.canvases.length,
      nodes:portable.project.canvases.reduce((s,c)=>s+c.nodes.length,0),
      workflows:portable.workflows.length,
      workflowNames:portable.workflows.map((wf)=>wf.label),
      conflicts,
      missing:portable.missing.length,
    }
    if(typeof projectName==='string'&&projectName.trim())portable.customProjectName=projectName.trim().slice(0,80);
    return restore(a,w,null,portable)
  })
  post('pack', async ({ id, brief, tags, withEnvironment }) => {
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
      if(withEnvironment===true&&app.locals.runtimeManifest){
        data.environments=await Promise.all(data.workflows.map(wf=>app.locals.runtimeManifest(wf)));
      }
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
  app.get('/api/v2/download/:key', async (req, res) => {
    const item = downloads.get(req.params.key);
    if (!item) return res.sendStatus(404);
    if (req.get('X-Qiyu-Download') === 'save') {
      try { res.json(await app.locals.downloads.save('Qiyu-project.zip', item.zip)); }
      catch (err) { res.status(400).json({error:err.message}); }
      finally { item.clear(); }
      return;
    }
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
