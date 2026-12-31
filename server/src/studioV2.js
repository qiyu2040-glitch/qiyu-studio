import { mediaPreview } from './mediaPreview.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import sharp from 'sharp';
import { projects } from './projectV2.js';
import { queuePolicy } from './queueV2.js';
import {
  convertUiWorkflowToApi,
  analyzeComfyApiWorkflow,
  isUiWorkflowGraph,
  syncUiGraphWithPromptGraph,
} from './customWorkflowStore.js';

async function digest(file) {
  const h = createHash('sha256');
  for await (const buf of fs.createReadStream(file)) h.update(buf);
  return h.digest('hex');
}
export async function duplicates(config) {
  const sizes = new Map(),
    seen = new Set(),
    errors = [];
  const roots = [
    config.modelsRoot,
    config.comfyDir && path.join(config.comfyDir, 'models'),
    ...(config.sharedRoots || []),
    ...(process.env.QIYU_EXTRA_MODEL_ROOTS || '').split(path.delimiter),
  ].filter(Boolean);
  async function scan(dir) {
    try {
      const key = await fs.promises.realpath(dir);
      if (seen.has(key)) return;
      seen.add(key);
      for (const item of await fs.promises.readdir(dir, { withFileTypes: true })) {
        const file = path.join(dir, item.name);
        if (item.isDirectory()) await scan(file);
        else if (item.isFile() && /\.(safetensors|ckpt|pth|bin|pt|gguf|onnx|sft)$/i.test(file)) {
          const { size } = await fs.promises.stat(file);
          if (!size) continue;
          if (!sizes.has(size)) sizes.set(size, []);
          sizes.get(size).push(file);
        }
      }
    } catch {
      errors.push(dir);
    }
  }
  for (const r of roots) await scan(r);
  const groups = new Map();
  for (const files of sizes.values())
    if (files.length > 1)
      for (const file of files) {
        try {
          const hash = await digest(file);
          if (!groups.has(hash)) groups.set(hash, []);
          groups.get(hash).push(file);
        } catch {
          errors.push(file);
        }
      }
  return { roots: [...new Set(roots)], groups: [...groups.values()].filter((x) => x.length > 1), errors };
}
export async function similar(a, items) {
  const bins = new Map(), tones = new Map(),
    pairs = [];
  let skipped = 0;
  for (const item of items.filter((x) => x.type === 'image')) {
    try {
      if (!item.url.startsWith('/media/')) throw Error();
      const data = await sharp(a.resolveMediaPath(item.url))
        .rotate()
        .flatten({background:'#141414'}).toColourspace('srgb')
        .resize(32, 32, { fit: 'fill' })
        .raw()
        .toBuffer();
      const color=[0,0,0],gray=Array(64).fill(0);
      let squareSum=0;
      for(let i=0;i<data.length;i+=3){
        const cell=((i/3) >> 7)*8 + (((i/3) >> 2)&7);
        gray[cell]+=data[i]*299+data[i+1]*587+data[i+2]*114;
        for(let c=0;c<3;c++){
          color[c]+=data[i+c]/1024;
          squareSum+=data[i+c]**2;
        }
      }
      const contrast=Math.sqrt(Math.max(0,squareSum/data.length-color.reduce((a,x)=>a+x*x,0)/3));
      let hash = 0n;
      for (let i = 0; i < 64; i++) hash = hash * 2n + BigInt(gray[i] > gray[i%8===7 ? i-7 : i+1]);
      // With at most five differing bits, at least one of six bands is identical.
      const candidates=new Set();
      const current={id:item.id,hash,color,data,contrast};
      // Low contrast details can flip many hash bits after JPEG encoding.
      // Retrieve neighbouring mean RGB buckets and verify the full thumbnail.
      const [r,g,b]=color.map(c=>Math.floor(c/12));
      for(let x=r-1;x<=r+1;x++)for(let y=g-1;y<=g+1;y++)for(let z=b-1;z<=b+1;z++){
        const list=tones.get(x*1024+y*32+z);
        if(list)for(const prev of list)candidates.add(prev);
      }
      const key=r*1024+g*32+b;
      if(!tones.has(key))tones.set(key,[]);
      tones.get(key).push(current);
      for(let band=0;band<6;band++){
        const key=band*2048+Number((hash>>BigInt(band*11))&2047n);
        if(!bins.has(key))bins.set(key,[]);
        const list=bins.get(key);
        for(const prev of list)candidates.add(prev);
        list.push(current);
      }
      for (const prev of candidates) {
        if(color.some((value,i)=>Math.abs(prev.color[i]-value)>48))continue;
        let n = prev.hash ^ hash,
          d = 0;
        while (n && d <= 5) {
          d++;
          n &= n - 1n;
        }
        let square=0;
        const limit=Math.max(3,Math.min(d<=5?12:9,Math.min(contrast,prev.contrast)*0.22));
        if(color.some((value,i)=>Math.abs(prev.color[i]-value)>limit*1.74))continue;
        for(let k=0;k<data.length;k++){
          square+=(data[k]-prev.data[k])**2;
          if(square>limit*limit*data.length)break;
        }
        const deviation=Math.sqrt(square/data.length);
        if(deviation<=limit)pairs.push([prev.id,item.id,Math.round(deviation*10)/10]);
        if (pairs.length >= 300) return { pairs:pairs.sort((a,b)=>a[2]-b[2]), skipped, truncated: true };
      }

    } catch {
      skipped++;
    }
  }
  pairs.sort((a,b)=>a[2]-b[2]);
  return { pairs, skipped };
}
export function installV2(app, a, q, bridge, w, config, zip) {
  const python = async (...args) => {
    try {
      const r = await promisify(execFile)(
        (args[0]==='export'||args[0]==='import') ? config.toolsPython || config.pythonExe : config.pythonExe,
        [path.join(config.projectRoot, 'server/src/studio_archive.py'), ...args],
        { windowsHide: true, timeout: 600000 },
      );
      return JSON.parse(r.stdout || '{}');
    } catch (e) {
      throw Error('请检查本地 Python 环境及 ZIP 格式。' + (e.stderr?.trim().split('\n').pop() || e.code || ''));
    }
  };
  app.use('/api/v2', (req, res, next) => {
    if (
      req.method === 'POST' &&
      (req.get('X-Qiyu-Studio') !== '2' ||
        !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.get('origin') || '') ||
        new URL(req.get('origin')).host !== req.get('host'))
    )
      return res.status(403).json({ error: '仅允许从本机画布操作' });
    next();
  });
  const handle = (fn) => async (req, res) => {
    try {
      res.json(await fn(req.body, req.file?.path));
    } catch (e) {
      res.status(400).json({ error: e.message });
    } finally {
      if (req.file) fs.unlink(req.file.path, () => {});
    }
  };
  const post = (route, fn) => app.post('/api/v2/' + route, handle(fn));
  const upload = (route, fn) =>
    app.post('/api/v2/' + route, (req, res) =>
      zip.single('file')(req, res, (err) => {
        if (err || !req.file) return res.status(400).json({ error: err?.message || '请选择 ZIP' });
        handle(fn)(req, res);
      }),
    );
  mediaPreview(app, a, config);
  projects(app, post, upload, a, w, python);
  queuePolicy(post, q, bridge);
  let scan;
  post('duplicates', () => (scan ||= duplicates(config).finally(() => (scan = null))));
  // Only retain fields touched by the last batch, so undo preserves later unrelated edits.
  const lastBatch = new Map();
  post('assets', async ({ ids, folder, prefix, assign, compare, projectId, undo }) => {
    const prior = lastBatch.get(projectId);
    if (undo) {
      if (!prior || prior.key !== undo) throw Error('此批操作已过期，无法撤销');
      ids = prior.changes.map(change => change.id);
    }
    if (!Array.isArray(ids) || !ids.length || ids.length > 10000 || projectId !== a.currentProjectId())
      throw Error('请重新选择资产');
    const byId = new Map(a.db.assets.map((x) => [x.id, x]));
    const items = [...new Set(ids)].map((id) => byId.get(id));
    if (items.includes(undefined)) throw Error('资产已变更，请刷新');
    if (undo) {
      const old = a.db.assets;
      for (const {id, before, after} of prior.changes) {
        const current = byId.get(id);
        if (Object.keys(after).some(key => current[key] !== after[key]))
          throw Error('资产已被修改，已取消整批撤销，请刷新核对');
        byId.set(id, {...current, ...before});
      }
      a.db.assets = old.map(x => byId.get(x.id));
      try { a.save(); } catch (e) { a.db.assets = old; throw e; }
      lastBatch.delete(projectId);
      return { count: items.length };
    }
    if (compare) return similar(a, items);
    const dir = String(folder || '')
      .split(/[\\/]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (dir.some((x) => x === '..' || x === '.') || dir.join('/').length > 200) throw Error('文件夹名称无效');
    const old = a.db.assets;
    items.forEach((x, i) =>
      byId.set(x.id, {
        ...x,
        ...(assign ? { projectId, projectName: a.db.project?.projectName || '未命名项目' } : {}),
        ...(folder !== undefined ? { folder: dir.join('/') } : {}),
        ...(prefix?.trim() ? { name: prefix.trim().slice(0, 80) + '_' + String(i + 1).padStart(3, '0') } : {}),
      }),
    );
    a.db.assets = old.map((x) => byId.get(x.id));
    try {
      a.save();
    } catch (e) {
      a.db.assets = old;
      throw e;
    }
    const key = randomUUID();
    const fields = [...(assign ? ['projectName','projectId'] : []),
      ...(folder !== undefined ? ['folder'] : []), ...(prefix?.trim() ? ['name'] : [])];
    const snapshot = item => Object.fromEntries(fields.map(field => [field,item[field]]));
    lastBatch.delete(projectId);
    if (lastBatch.size >= 8) lastBatch.delete(lastBatch.keys().next().value);
    lastBatch.set(projectId, {key, changes: items.map(item =>
      ({id:item.id, before:snapshot(item), after:snapshot(byId.get(item.id))}))});
    return { count: items.length, undo: key };
  });
  const backups = new Map();
  post('sync', async ({ action, id, remote, revision }) => {
    if (bridge.mode === 'cloud') throw Error('请切回本地引擎');
    if (action === 'list') return { files: await bridge.listRemoteWorkflows() };
    const wf = w.getByIdOrPreset(id);
    if (!wf) throw Error('请选择自定义工作流');
    if (action === 'push') {
      const name = 'Qiyu-' + wf.id + '-' + Date.now() + '.json';
      const hasUi = isUiWorkflowGraph(wf.uiGraph);
      const pushBody = hasUi
        ? syncUiGraphWithPromptGraph(wf.uiGraph, wf.promptGraph, wf.uiWidgetMap)
        : wf.promptGraph;
      const r = await fetch(
        bridge.baseUrl + '/api/userdata/' + encodeURIComponent('workflows/' + name) + '?overwrite=false',
        {
          method: 'POST',
          headers: { ...bridge.getRequestHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify(pushBody),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (!r.ok) throw Error('ComfyUI 写入失败 ' + r.status);
      return {
        file: name,
        preservedLayout: hasUi,
        message: hasUi
          ? '已保留原画布布局/分组/注释并推送副本，请在原生界面刷新后打开 ' + name + '。'
          : '已另存 API 工作流，请在原生界面刷新后打开 ' + name + '，编辑并保存后再拉取。',
      };
    }
    if (
      q.jobs.some((j) => ['running', 'queued', 'paused_recovery'].includes(j.status) && [wf.id,'custom:'+wf.id].includes(j.spec?.modelPreset))
    )
      throw Error('当前工作流有任务未结束');
    if (action === 'undo') {
      const prior=backups.get(wf.id);
      if (!prior) throw Error('本次服务运行期间没有同步备份');
      if (wf !== prior.after) throw Error('同步后已有新编辑，已保留当前版本');
      w.upsert(prior.before);
      backups.delete(wf.id);
      return { message: '已恢复上次同步前的工作流' };
    }
    if (!['preview','pull'].includes(action) || !remote) throw Error('请选择原生工作流');
    const raw = await bridge.fetchRemoteWorkflow(remote);
    const { promptGraph, missingNodes, embeddedModels, convertedFromUi, widgetIndexMap } = await convertUiWorkflowToApi(raw, bridge);
    if (missingNodes?.length) throw Error('缺少节点 ' + missingNodes.join('、'));
    const analysis = analyzeComfyApiWorkflow(promptGraph);
    if (
      w.getByIdOrPreset(id) !== wf ||
      q.jobs.some((j) => ['running', 'queued', 'paused_recovery'].includes(j.status) && [wf.id,'custom:'+wf.id].includes(j.spec?.modelPreset))
    )
      throw Error('工作流已发生变更，请重试');
    if (analysis.kind !== wf.kind) throw Error('工作流类型不一致');
    const mappings = {...analysis.mappings};
    const changes = [], remapped = [], kept = [];
    for (const [key, binding] of Object.entries(wf.mappings || {})) {
      if (binding == null) { mappings[key] = binding; continue; }
      const {nodeId,field} = binding;
      const left = wf.promptGraph[nodeId], right = promptGraph[nodeId];
      const value = right?.inputs?.[field];
      if (left && right && right.class_type === left.class_type && Object.hasOwn(right.inputs || {},field)
          && value != null && typeof value !== 'object' && typeof left.inputs?.[field] === typeof value) {
        mappings[key] = binding;
        kept.push(key);
      } else remapped.push(key);
    }
    for (const nodeId of new Set([...Object.keys(wf.promptGraph),...Object.keys(promptGraph)])) {
      const left = wf.promptGraph[nodeId], right = promptGraph[nodeId];
      if (!left || !right || left.class_type !== right.class_type) {
        changes.push('#'+nodeId+' '+(left?.class_type || '新增')+' → '+(right?.class_type || '已移除'));
        continue;
      }
      const a=left.inputs || {}, b=right.inputs || {};
      for (const field of new Set([...Object.keys(a),...Object.keys(b)])) {
        if (JSON.stringify(a[field]) === JSON.stringify(b[field])) continue;
        const describe = value => value === undefined ? '无' : typeof value === 'number' || typeof value === 'boolean'
          ? String(value) : Array.isArray(value) ? '连线' : '文本';
        const from=describe(a[field]), to=describe(b[field]);
        changes.push('#'+nodeId+' '+left.class_type+' · '+field+(from===to?' 已变更':'　'+from+' → '+to));
      }
    }
    const digest=createHash('sha256').update(JSON.stringify([wf,remote,promptGraph])).digest('hex');
    const detail = [changes.length+' 处变化，保留 '+kept.length+' 个原参数映射',
      ...(remapped.length ? ['原映射失效，请复查 '+remapped.join('、')] : []),
      ...changes.slice(0,30),...(changes.length>30 ? ['另有 '+(changes.length-30)+' 处变化'] : [])].join('\n');
    if(action==='preview')return {revision:digest,message:detail};
    if(revision !== digest)throw Error('文件或画布工作流已变动，请重新预览');
    const preservedUi = Boolean(convertedFromUi && isUiWorkflowGraph(raw));
    w.upsert({
      ...wf,
      sourceRemotePath: remote,
      promptGraph,
      uiGraph: preservedUi ? raw : null,
      uiWidgetMap: preservedUi ? (widgetIndexMap || null) : null,
      mappings,
      embeddedModels,
      defaultSteps: promptGraph[mappings.steps?.nodeId]?.inputs?.[mappings.steps?.field] ?? analysis.defaultSteps,
    });
    backups.set(wf.id,{before:wf,after:w.getByIdOrPreset(id)});
    return {
      preservedLayout: preservedUi,
      message:
        '已同步 ' +
        analysis.nodeCount +
        ' 个节点' +
        (preservedUi ? '（已保留原生画布布局与注释）' : '') +
        '，请检查映射及节点参数',
    };
  });
  let locked = false;
  async function plugin({ action, name, sha, cleanupEnv }, file) {
    if (!config.comfyDir || bridge.mode === 'cloud') throw Error('请配置本地 ComfyUI 目录');
    if (!/^[\w-]{1,85}$/.test(name) || ['.', '..'].includes(name.toLowerCase()))
      throw Error('请填写有效的插件目录名');
    const hash = file && (await digest(file));
    if (action === 'inspect' && file)
      return { ...(await python('inspect', config.comfyDir, file, name)), sha: hash };
    if (!((action === 'install' && file && sha === hash) || (action === 'rollback' && !file)))
      throw Error('请重新检查插件');
    if (locked) throw Error('正在处理插件');
    locked = true;
    try {
      if (q.running || q.jobs.some((j) => j.status === 'queued') || bridge.connected || bridge.child?.pid)
        throw Error('请先停止本地 ComfyUI 并清空待派发任务');
      const extraArgs = action === 'rollback' && (cleanupEnv === true || cleanupEnv === '1' || cleanupEnv === 'true') ? ['1'] : [];
      return await python(action, config.comfyDir, file || '-', name, ...extraArgs);
    } finally {
      locked = false;
    }
  }
  upload('plugin', plugin);
  post('rollback', plugin);
}
