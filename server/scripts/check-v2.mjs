import { applyControls } from '../src/workflowControls.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { STUDIO_CONFIG } from '../src/config.js';
import { installV2 } from '../src/studioV2.js';
import { queuePolicy, retryTransient } from '../src/queueV2.js';
import { AssetStore } from '../src/assetStore.js';
import { CustomWorkflowStore } from '../src/customWorkflowStore.js';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qy-v2-test-'));
delete process.env.SAMPLE_VIDEO_DIR;
const app = express();
app.use(express.json());
const a = new AssetStore(root),
  w = new CustomWorkflowStore(root);
const config = { ...STUDIO_CONFIG, comfyDir: root, modelsRoot: path.join(root, 'shared') };
delete process.env.QIYU_EXTRA_MODEL_ROOTS;
const graph = {
  1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'test.safetensors' } },
  2: {
    class_type: 'KSampler',
    inputs: { steps: 20, cfg: 4, sampler_name: 'euler', scheduler: 'normal', denoise: 1 },
  },
  3: { class_type: 'SaveImage', inputs: { images: ['2', 0] } },
};
const test = { prompt: structuredClone(graph), meta: {} };
test.prompt[2].inputs.seed = 1;
const settings = {
  steps: 28,
  cfg: 6.5,
  seed: 34,
  modelPreset: 'custom:a',
  experimentAxis: '步数 × CFG',
  workflowControls: { preset: 'custom:a', values: { '["2","KSampler","steps"]': 11 } },
};
applyControls(test, settings);
assert.equal(test.prompt[2].inputs.steps, 28);
assert.equal(test.prompt[2].inputs.cfg, 6.5);
assert.equal(test.prompt[2].inputs.seed, 34);
const lora = { ...settings, experimentAxis: 'LoRA', loraName: 'demo.safetensors', loraStrength: 0.4 };
assert.throws(() => applyControls(test, lora), /LoRA/);
test.prompt[4] = { class_type: 'LoraLoader', inputs: { lora_name: 'old', strength_model: 1 } };
applyControls(test, lora);
assert.equal(test.prompt[4].inputs.strength_model, 0.4);
assert.equal(test.prompt[4].inputs.lora_name, 'demo.safetensors');
const wf = w.upsert({ kind: 'image', promptGraph: graph, label: 'QA' });
const bridge = {
  connected: false,
  mode: 'local',
  listRemoteWorkflows: async () => [{ path: 'test.json' }],
  fetchRemoteWorkflow: async () => ({ ...graph, 2: { ...graph[2], inputs: { ...graph[2].inputs, steps: 31 } } }),
};
installV2(app, a, { jobs: [] }, bridge, w, config, multer({ dest: root }));
const srv = app.listen(0, '127.0.0.1');
await new Promise((resolve) => srv.once('listening', resolve));
const origin = 'http://127.0.0.1:' + srv.address().port;
async function post(route, data = {}, err = false) {
  const form = data instanceof FormData;
  const r = await fetch(origin + '/api/v2/' + route, {
    method: 'POST',
    body: form ? data : JSON.stringify(data),
    headers: { origin, 'X-Qiyu-Studio': '2', ...(form ? {} : { 'Content-Type': 'application/json' }) },
  });
  const out = await r.json();
  assert.equal(r.ok, !err, JSON.stringify(out).slice(0, 220));
  return out;
}
try {
  for (const d of ['shared', 'models', 'custom_nodes', 'recipes']) fs.mkdirSync(path.join(root, d));
  for (const name of ['shared/a.pt', 'models/b.pt']) fs.writeFileSync(path.join(root, name), 'fixture');
  assert.equal((await post('duplicates')).groups.length, 1);
  const items = [];
  for (const f of ['a', 'b']) {
    await sharp({ create: { width: 20, height: 40, channels: 3, background: '#5080a0' } })
      .png()
      .toFile(path.join(root, 'media', f + '.png'));
    items.push(a.addAsset({ type: 'image', name: f, url: '/media/' + f + '.png', recipeId: 'job-abc' }));
  }
  a.addAsset({ type: 'image', name: 'exclude', projectId: 'different', url: '/media/other.png' });
  fs.writeFileSync(
    path.join(root, 'recipes/job-abc.json'),
    JSON.stringify({ spec: { modelPreset: wf.presetId }, compiled: { prompt: graph } }),
  );
  const thumb = await fetch(origin + '/api/v2/preview?url=/media/a.png');
  assert.equal(thumb.headers.get('content-type'), 'image/webp');
  assert.equal((await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).width, 20);
  fs.copyFileSync(new URL('../../web/public/plaza/crane.mp4', import.meta.url), path.join(root, 'media', 'v.mp4'));
  const frame = await fetch(origin + '/api/v2/preview?url=/media/v.mp4');
  assert.equal(frame.headers.get('content-type'), 'image/jpeg');
  assert.equal((await sharp(Buffer.from(await frame.arrayBuffer())).metadata()).width, 320);
  const args = { ids: items.map((x) => x.id), projectId: a.currentProjectId() };
  assert.equal((await post('assets', { ...args, compare: true })).pairs.length, 1);
  const original=items.map(x=>x.name);
  const batch=await post('assets',{...args,prefix:'试改',folder:'章节/室内/雪'});
  const getItems=()=>args.ids.map(id=>a.db.assets.find(x=>x.id===id));
  assert.equal(getItems()[0].folder,'章节/室内/雪');
  assert.equal(getItems()[1].name,'试改_002');
  getItems()[1].name='另改';
  await post('assets',{...args,undo:batch.undo},true);
  assert.equal(getItems()[0].name,'试改_001');
  getItems()[1].name='试改_002';
  await post('assets',{projectId:args.projectId,undo:batch.undo});
  assert.deepEqual(getItems().map(x=>x.name),original);
  assert(!getItems()[0].folder);
  await post('assets',{...args,undo:batch.undo},true);
  await post('assets', { ...args, prefix: '镜头', folder: '章节/外景' });
  a.addAsset({type:'image',name:'foreign',projectId:'foreign',url:items[0].url});
  fs.copyFileSync(path.join(root,'recipes/job-abc.json'),path.join(root,'recipes/job-older.json'));
  const nodes = [
    {
      id: 'node-a',
      modelPreset: wf.presetId,
      mediaUrl: items[0].url,
      versions: [{ job: 'job-abc', url: items[0].url },{job:'job-older',url:items[1].url}],
    },
  ];
  a.saveProject({
    projectName: '演示',
    nodes,
    edges: [],
    groups: [],
    activeCanvasId: 'tab',
    canvases: [{ id: 'tab', name: '画布', nodes, edges: [], groups: [] }],
  });
  const r = await post('pack', { id: args.projectId, brief: '迁移测试' });
  assert.equal(r.count, 2);
  assert.deepEqual(r.missing, []);
  const archive = await (await fetch(origin + '/api/v2/download/' + r.key)).blob();
  const body = new FormData();
  body.append('file', archive, 'new.zip');
  const imported = await post('unpack', body);
  assert.equal(imported.count, 2);
  assert.equal(imported.brief, '迁移测试');
  const copy = a.db.otherProjects[0].nodes[0];
  assert.notEqual(copy.id, nodes[0].id);
  assert.notEqual(copy.mediaUrl, nodes[0].mediaUrl);
  assert.notEqual(copy.modelPreset, wf.presetId);
  assert.ok(fs.existsSync(a.resolveMediaPath(copy.mediaUrl)));
  assert.ok(fs.existsSync(path.join(root, 'recipes', copy.versions[0].job + '.json')));
  assert.notEqual(copy.versions[1].job,'job-older');
  assert.ok(fs.existsSync(path.join(root,'recipes',copy.versions[1].job+'.json')));
  assert(!a.db.assets.some(x=>x.name==='foreign'&&x.projectId===imported.id));
  assert.equal(a.db.assets[0].folder, '章节/外景');
  assert.equal(a.db.assets[0].projectId, imported.id);
  assert.equal(a.currentProjectId(), args.projectId);
  assert.equal((await post('sync', { action: 'list' })).files.length, 1);
  const request={id:wf.presetId,remote:'test.json'};
  const preview=await post('sync',{...request,action:'preview'});
  assert.match(preview.message,/20 → 31/);
  assert.equal(w.getByIdOrPreset(wf.id).promptGraph[2].inputs.steps,20);
  const local = w.getByIdOrPreset(wf.id);
  const save = w.saveDisk;
  w.saveDisk=()=>{throw Error('disk full')};
  assert.throws(()=>w.upsert({...local,label:'未落盘'}));
  assert.equal(w.getByIdOrPreset(wf.id),local);
  w.saveDisk=save;
  await post('sync',{...request,action:'pull',revision:'old'},true);
  await post('sync',{...request,action:'pull',revision:preview.revision});
  assert.equal(w.getByIdOrPreset(wf.id).promptGraph[2].inputs.steps, 31);
  await post('sync', { action: 'undo', id: wf.presetId });
  assert.equal(w.getByIdOrPreset(wf.id).promptGraph[2].inputs.steps, 20);
  const extra={...graph, 5:graph[2]};
  w.upsert({...w.getByIdOrPreset(wf.id),promptGraph:extra,mappings:{steps:{nodeId:'5',field:'steps'}}});
  bridge.fetchRemoteWorkflow=async()=>extra;
  const again=await post('sync',{...request,action:'preview'});
  await post('sync',{...request,action:'pull',revision:again.revision});
  assert.equal(w.getByIdOrPreset(wf.id).mappings.steps.nodeId,'5');
  w.upsert({...w.getByIdOrPreset(wf.id),label:'新编辑'});
  await post('sync',{action:'undo',id:wf.presetId},true);
  assert.equal(w.getByIdOrPreset(wf.id).label,'新编辑');
  const file = path.join(root, 'demo.zip');
  const plugin = (bad = false) => {
    execFileSync(
      config.pythonExe,
      [
        '-c',
        'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w");z.writestr(sys.argv[2],"# demo");z.writestr("demo/requirements.txt","example-fixture==1");z.close()',
        file,
        bad ? '../x' : 'demo/__init__.py',
      ],
      { windowsHide: true },
    );
    const form = new FormData();
    form.append('name', 'demo');
    form.append('action', 'inspect');
    form.append('file', new Blob([fs.readFileSync(file)]), 'demo.zip');
    return form;
  };
  await post('plugin', plugin(true), true);
  const form = plugin(),
    info = await post('plugin', form);
  assert.equal(info.files, 2);
  form.set('action', 'install');
  form.set('sha', info.sha);
  await post('plugin', form);
  assert.ok(fs.existsSync(path.join(root, 'custom_nodes/demo/__init__.py')));
  await post('rollback', { action: 'rollback', name: 'demo' });
  assert.ok(!fs.existsSync(path.join(root, 'custom_nodes/demo')));
  const q = { jobs: [{ status: 'running', id: 'j' }], saveState() {}, broadcastQueue() {}, comfyBridge: bridge };
  let apply,
    called = 0;
  bridge.engineQueue = async () => ({ pending: [], running: [] });
  const check = queuePolicy(
    (_, fn) => (apply = fn),
    q,
    bridge,
    async () => {
      called++;
    },
  );
  apply({ retries: 1 });
  assert.equal(retryTransient(q, {}, Error('ECONNRESET'), true), false);
  assert.equal(retryTransient(q, {}, Error('ECONNRESET'), false), true);
  clearTimeout(q.waitingRetry);
  if (process.platform === 'win32') {
    apply({ ids: ['j'], action: 'sleep', confirm: 'confirm-sleep' });
    q.jobs[0].status = 'completed';
    await check();
    assert.equal(apply({}).remaining, 60);
    apply({ action: 'cancel' });
    await check();
    assert.equal(called, 0);
  }
  console.log(
    'PASS V2 duplicates, similarity, ZIP copy, recipes, workflow sync/undo, offline plugin inspection/install/rollback, retry and cancel',
  );
} finally {
  srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
