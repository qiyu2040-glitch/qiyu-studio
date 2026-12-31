// No external requests, package installs, real models, GPU work or user data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { STUDIO_CONFIG as cfg } from '../src/config.js';
import { changeSettings, applyProfiles, sharedConfig, detectPack } from '../src/localProfiles.js';
import { environment, snapshots } from '../src/studioSnapshots.js';
import { installComfyPlugins, inspectWorkflowDeps, downloadModelFile } from '../src/workflowDepsService.js';
import { advise, workflowHub, makeManifest, ModelQueue, localTools } from '../src/workflowHub.js';
import { CustomWorkflowStore, remapGraphModels } from '../src/customWorkflowStore.js';
import { ComfyBridge } from '../src/comfyBridge.js';
import { applyControls } from '../src/workflowControls.js';
const real = global.fetch;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-test-hub-'));
const dir = path.join(temp, 'ComfyUI'),
  models = path.join(dir, 'models'),
  nodes = path.join(dir, 'custom_nodes');
const py = path.join(temp, 'python_embeded'),
  lib = path.join(py, 'Lib/site-packages'),
  data = path.join(temp, 'server/data');
const mkdir = (d) => fs.mkdirSync(d, { recursive: true });
const file = (dest, txt = 'test') => {
  mkdir(path.dirname(dest));
  fs.writeFileSync(dest, txt);
};
const ok = (name) => console.log('PASS', name);
let server;
try {
  delete process.env.QIYU_EXTRA_MODEL_ROOTS;
  mkdir(path.join(dir, 'comfy'));
  mkdir(nodes);
  mkdir(data);
  file(path.join(dir, 'main.py'));
  file(path.join(py, 'python.exe'));
  file(path.join(py, 'python311.dll'));
  mkdir(path.join(lib, 'torch-2.8.0+cu128.dist-info'));
  file(path.join(models, 'loras', 'same.safetensors'));
  const alt = path.join(temp, 'library');
  file(path.join(alt, 'Stable-diffusion', 'sub', 'same.safetensors'));
  Object.assign(cfg, {
    comfyDir: dir,
    modelsRoot: models,
    pythonExe: path.join(py, 'python.exe'),
    projectRoot: temp,
    externalOnly: false,
    sharedLibraries: [],
    sharedRoots: [],
  });
  const portable = detectPack(temp);
  assert.equal(portable.pythonExe, cfg.pythonExe);
  assert.throws(() => detectPack(temp, 99999));
  changeSettings(cfg, 'save', { dir: temp, port: 8811 });
  const active = { projectRoot: temp };
  applyProfiles(active);
  assert.equal(active.comfyUrl, 'http://127.0.0.1:8811');
  changeSettings(cfg, 'save', { external: true, port: 8288 });
  applyProfiles(active);
  assert(active.externalOnly && !active.comfyDir && !active.modelsRoot);
  const localBridge = Object.create(ComfyBridge.prototype);
  const localEndpoint = {
    id: 'local-default',
    url: 'http://127.0.0.1:8811',
    authType: 'header',
    customHeaderName: 'X-Test-Only',
    authToken: 'fixture',
  };
  localBridge.getActiveProfile = () => localEndpoint;
  localBridge.baseUrl = active.comfyUrl;
  const previousProfile = cfg.profileId;
  cfg.profileId = active.profileId;
  assert.deepEqual(localBridge.getRequestHeaders({ 'Content-Type': 'application/json' }), {
    'Content-Type': 'application/json',
  });
  assert.equal(localBridge.getRequestHeaders({}, localEndpoint.url)['X-Test-Only'], 'fixture');
  localEndpoint.id = 'other';
  assert.deepEqual(localBridge.getRequestHeaders(), {}, '切换实例地址不携带原配置鉴权');
  localBridge.baseUrl = localEndpoint.url;
  assert.equal(localBridge.getRequestHeaders()['X-Test-Only'], 'fixture');
  cfg.profileId = previousProfile;
  ok('整合包识别、隔离设置、仅连接不接管、独立端点请求头');
  changeSettings(cfg, 'library', { dir: alt });
  assert.equal(JSON.parse(fs.readFileSync(sharedConfig(cfg, data))).qiyu_0.checkpoints, 'Stable-diffusion');
  const graph = {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'same.safetensors' } },
    2: { class_type: 'SeedVR2VideoUpscaler', inputs: { steps: 12, model: ['1', 0], prompt: 'private text' } },
  };
  const bridge = {
    connected: false,
    mode: 'local',
    probe: async () => {},
    engineQueue: async () => ({ pending: [], running: [] }),
    baseUrl: 'http://mock.invalid',
  };
  const options = { promptGraph: graph };
  global.fetch = async () => {
    throw Error('offline');
  };
  let report = await inspectWorkflowDeps(options, bridge, { quick: true });
  assert(!report.verified && report.uncheckedNodes.length === 2 && report.missingNodes.length === 0);
  assert.equal(report.matches[0].candidates[0], 'sub/same.safetensors');
  assert.equal(report.matches[0].locations.length, 1);
  changeSettings(cfg, 'unlink', { dir: alt });
  assert(fs.existsSync(path.join(alt, 'Stable-diffusion', 'sub', 'same.safetensors')));
  ok('同类型候选、不同类型同名文件、移除映射不删文件、离线不误报');
  bridge.connected = true;
  report = await inspectWorkflowDeps(options, bridge, { quick: true });
  assert(!report.verified && report.uncheckedNodes.length === 2);
  let missing = true;
  global.fetch = async (url) => {
    assert(url.startsWith(bridge.baseUrl + '/object_info/'));
    const type = url.split('/').pop();
    return Response.json(
      missing && type.startsWith('Seed')
        ? {}
        : { [type]: { input: { required: { ckpt_name: [['same.safetensors']] } } } },
    );
  };
  report = await inspectWorkflowDeps(options, bridge, { quick: true });
  assert.equal(report.missingPlugins.length, 1);
  assert(!report.verified && report.matches[0].state === 'ready');
  const repo = report.missingPlugins[0].repoUrl;
  const dest = path.join(nodes, report.missingPlugins[0].repoName);
  let fail = true,
    clones = 0;
  const run = async (exe, args) => {
    if (args[0] === 'clone') {
      clones++;
      file(path.join(args[args.length - 1], '__init__.py'));
      file(path.join(args[args.length - 1], 'requirements.txt'));
      return {};
    }
    if (exe === 'git') return { stdout: repo };
    if (fail) throw Error('mock pip failure');
    return { stdout: '[]' };
  };
  let r = await installComfyPlugins([repo], run);
  assert(!r.ok);
  assert.equal(r.results[0].status, 'dependency_failed');
  assert(!fs.existsSync(dest));
  fail = false;
  r = await installComfyPlugins([repo], run);
  assert.equal(clones, 1);
  assert.equal(r.results[0].status, 'pending_restart');
  assert(!(await inspectWorkflowDeps(options, bridge, { quick: true })).verified);
  missing = false;
  report = await inspectWorkflowDeps(options, bridge, { quick: true });
  assert(report.verified);
  const conflict = await installComfyPlugins([repo], async () => ({ stdout: 'other' }));
  assert(!conflict.ok);
  const mixed = await installComfyPlugins([repo, 'https://github.com/test/other-repo'], async (exe, args) => {
    if (args[0] === 'clone') throw Object.assign(new Error('missing'), { code: 'ENOENT', path: 'git' });
    return run(exe, args);
  });
  assert(!mixed.ok);
  assert.deepEqual(
    mixed.results.map((r) => r.status),
    ['pending_restart', 'failed'],
  );
  assert.match(mixed.results[1].message, /Git/);
  ok('超时未知、插件映射、依赖失败、单项重试、待重启、实际复检、同名保护');
  const env = await environment(cfg);
  const inspectTools = { platform: 'win32', search: temp, windows: temp };
  assert((await localTools(env, inspectTools)).every(([, pass]) => !pass));
  file(path.join(temp, 'git.exe'));
  for (const name of ['vcruntime140.dll', 'msvcp140.dll', 'vcruntime140_1.dll'])
    file(path.join(temp, 'System32', name));
  assert((await localTools({ packages: { pip: '24.0' } }, inspectTools)).every(([, pass]) => pass));
  ok('本地只读检查 Git、pip、VC++ 系统文件及缺失状态');
  const manifest = makeManifest(graph, [], report, env);
  assert(!JSON.stringify(manifest).includes('private text') && !JSON.stringify(manifest).includes(temp));
  assert.equal(manifest.models.length, 1);
  assert.equal(manifest.plugins.length, 1);
  assert.equal(advise({ vramTotalMB: 8192 }, [], env).tight, true);
  assert.equal(advise({ vramTotalMB: 16384 }, [{ peakMB: 16000 }], env).tight, true);
  assert.equal(env.python, '3.11');
  assert.equal(env.packages.torch, '2.8.0+cu128');
  ok('清单无提示词与本机路径、低显存与历史峰值、独立 Python 元数据');
  const store = new CustomWorkflowStore(data);
  const wf = store.upsert({ ...options, label: 'demo', simpleFields: [{ id: 'steps' }] });
  const spec = {
    modelPreset: wf.presetId,
    workflowControls: {
      preset: wf.presetId,
      values: { [JSON.stringify(['2', 'SeedVR2VideoUpscaler', 'steps'])]: 18 },
    },
  };
  const compiled = store.buildPrompt(wf.presetId, spec, {});
  applyControls(compiled, spec);
  assert.equal(compiled.prompt[2].inputs.steps, 18);
  assert.equal(store.getByIdOrPreset(wf.id).promptGraph[2].inputs.steps, 12);
  assert.equal(store.exportPack(wf.id).workflows[0].simpleFields.length, 1);
  assert.equal(
    remapGraphModels(structuredClone(graph), { checkpoints: ['a/same.safetensors', 'b/same.safetensors'] }).length,
    0,
  );
  ok('简易参数传入实际编译路径、原模板不变、导出保留、重名不替换');
  const snap = snapshots(data, cfg);
  const point = await snap.take('test', true);
  mkdir(path.join(lib, 'newpkg-1.0.dist-info'));
  file(path.join(nodes, 'changed', 'user-file.txt'), 'keep');
  assert.equal((await snap.diff(point.id)).length, 2);
  const preserved = await snap.restore(point.id, async () => {});
  assert.equal((await snap.diff(point.id)).length, 0);
  assert.equal(fs.readFileSync(path.join(preserved[0], 'changed/user-file.txt'), 'utf8'), 'keep');
  file(path.join(nodes, 'original.txt'), 'dont move');
  await assert.rejects(
    snap.restore(point.id, async () => {
      throw Error('busy');
    }),
  );
  assert(fs.existsSync(path.join(nodes, 'original.txt')));
  ok('目录备份、差异、还原、保留原文件、忙时拒绝切换');
  const app = express();
  app.use(express.json());
  const q = { jobs: [{ status: 'running' }] };
  workflowHub(app, bridge, q, store, data);
  await assert.rejects(app.locals.installWorkflowPlugins([repo]), /空闲/);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const post = (action, body = {}, origin = 'http://127.0.0.1') =>
    real('http://127.0.0.1:' + server.address().port + '/api/studio-tools/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin },
      body: JSON.stringify(body),
    });
  assert.equal((await post('settings', { action: 'list' }, 'https://other.invalid')).status, 403);
  const check = await (await post('analyze', { id: wf.id })).json();
  assert(check.report.verified);
  assert((await (await post('manifest-check', { manifest })).json()).report.verified);
  bridge.connected = false;
  const offline = await (
    await post('analyze', { graph: { nodes: [{ id: 1, type: 'KSampler' }], links: [], last_node_id: 1 } })
  ).json();
  assert(offline.offline && !offline.report.verified);
  ok('队列互斥、外部来源拒绝、API 体检与清单核对、离线原生图预览');
  const payload = Buffer.from('0123456789');
  const url = 'https://models.invalid/one.bin';
  let n = 0;
  global.fetch = async (_url, opts) => {
    if (!n++) {
      return new Response(
        new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(payload.subarray(0, 3));
            opts.signal.addEventListener('abort', () => ctrl.error(Error('abort')));
          },
        }),
      );
    }
    assert.equal(opts.headers.Range, 'bytes=3-');
    return new Response(payload.subarray(3), { status: 206, headers: { 'content-range': 'bytes 3-9/10' } });
  };
  const dq = new ModelQueue(async () => {});
  const task = {
    url,
    filename: 'one.bin',
    targetDir: 'checkpoints',
    sha256: createHash('sha256').update(payload).digest('hex'),
  };
  const id = dq.add(task);
  assert.throws(() => dq.add(task), /已在/);
  const wait = async (fn) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw Error('timeout ' + JSON.stringify(dq.rows()));
  };
  await wait(() => dq.rows()[0].loaded === 3);
  await dq.command(id, 'pause');
  await wait(() => dq.rows()[0].status === 'paused');
  await dq.command(id, 'resume');
  await wait(() => dq.rows()[0].status === 'done');
  assert.equal(fs.readFileSync(path.join(models, 'checkpoints', 'one.bin'), 'utf8'), '0123456789');
  await assert.rejects(downloadModelFile({ ...task, exclusive: true }), /已存在/);
  global.fetch = async () => new Response(Buffer.from('damaged'));
  await assert.rejects(downloadModelFile({ ...task, filename: 'two.bin', exclusive: true }), /SHA-256/);
  assert(!fs.existsSync(path.join(models, 'checkpoints/two.bin')));
  ok('下载去重、暂停、断点续传、哈希校验、同名不覆盖、损坏文件不入库');
} finally {
  global.fetch = real;
  server?.close();
  if (temp.startsWith(path.join(os.tmpdir(), 'qiyu-test-hub-'))) fs.rmSync(temp, { recursive: true, force: true });
}
