import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { measureSources, sourceSettings, publicModelUrl, cloneUrl, searchModels } from '../src/publicSources.js';
import { acceleratorManager, launchOverlay, matchWheel } from '../src/studioAccelerators.js';
import { activeRuntime, snapshots } from '../src/studioSnapshots.js';
import { generationSummary, parseRecipe } from '../src/projectRecipe.js';
import { CustomWorkflowStore } from '../src/customWorkflowStore.js';
import { projects } from '../src/projectV2.js';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-extras-'));
const data = path.join(root, 'studio');
const dir = path.join(root, 'ComfyUI');
const py = path.join(root, 'python_embeded');
const file = (p, content = 'fixture') => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
};
const read = (p) => fs.readFileSync(p, 'utf8');
const cfg = { comfyDir: dir, pythonExe: file(path.join(py, 'python.exe')) };
const json = (x) => Response.json(x);
try {
  file(path.join(py, 'python312.dll'));
  const torch = path.join(py, 'Lib', 'site-packages', 'torch-2.10.0+cu128.dist-info');
  file(path.join(torch, 'RECORD'));
  file(path.join(dir, 'main.py'), 'old core');
  file(path.join(dir, 'comfy', 'cli_args.py'), '--use-sage-attention --use-flash-attention');
  file(path.join(dir, 'custom_nodes', 'Example', 'node.py'));
  for (const p of ['.env', 'user/name.txt', 'models/checkpoints/ignore.bin', 'input/skip.png', 'output/skip.png'])
    file(path.join(dir, p));
  assert.equal(sourceSettings(data).selected.git, -1);
  assert.equal(fs.existsSync(path.join(data, 'studio-sources.json')), false);
  const s = sourceSettings(data, { git: 1, hf: 1, pip: 2 });
  assert.deepEqual(sourceSettings(data).selected, s.selected);
  assert.throws(() => sourceSettings(data, { git: 2 }));
  assert.equal(
    cloneUrl('https://github.com/example/test', s),
    'https://gh-proxy.com/https://github.com/example/test',
  );
  const url = 'https://huggingface.co/user/repo/resolve/main/a.safetensors';
  assert.equal(publicModelUrl(url, s), url.replace('huggingface.co', 'hf-mirror.com'));
  for (const u of [
    url + '?foo=bar',
    url + '#x',
    url.replace('huggingface.co', 'other.test'),
    url.replace('resolve', 'blob'),
  ])
    assert.equal(publicModelUrl(u, s), u);
  const rows = await measureSources(
    async (u) =>
      new Response(
        u.includes('/info/refs') ? 'git-upload-pack' : u.includes('/simple/') ? '<a href="pip">' : '[]',
      ),
  );
  assert.equal(rows.length, 7);
  assert.ok(rows.every((r) => r.ms > 0));
  assert.ok((await measureSources(async () => new Response('invalid'))).every((x) => x.ms === null));
  console.log('PASS first-byte checks, source persistence, signed URL isolation');
  await assert.rejects(
    searchModels({ source: 'hf', query: 'C:/local/model' }, async () => assert.fail()),
    /公开/,
  );
  const hf = await searchModels({ source: 'hf', query: 'example' }, async () =>
    json([{ id: 'user/repo' }, { id: 'hidden', private: true }]),
  );
  assert.equal(hf.repos.length, 1);
  const files = await searchModels({ source: 'mirror', repo: hf.repos[0].name }, async (u) => {
    assert.ok(u.startsWith('https://hf-mirror.com/api/'));
    return json({
      siblings: [
        { rfilename: 'a b/model.gguf', lfs: { sha256: 'a'.repeat(64) } },
        { rfilename: 'bad.exe' },
        { rfilename: '../bad.pt' },
      ],
    });
  });
  assert.equal(files.total, 1);
  assert.equal(files.files[0].sha256.length, 64);
  assert.match(files.files[0].url, /a%20b\/model.gguf/);
  const civ = await searchModels({ source: 'civitai', query: 'example', cursor: 'CUR123' }, async (u) => {
    assert.ok(u.includes('cursor=CUR123') && !u.includes('page='));
    return json({
      metadata: { nextCursor: 'next123' },
      items: [
        {
          name: 'entry',
          modelVersions: [
            {
              id: 1,
              files: [
                { name: 'valid.safetensors', downloadUrl: 'https://civitai.com/api/download/models/1?type=Model' },
                { name: 'invalid.pt', downloadUrl: 'https://other.test/model' },
              ],
            },
          ],
        },
      ],
    });
  });
  assert.equal(civ.total, 1);
  assert.equal(civ.cursor, 'next123');
  console.log('PASS HF, mirror files and Civitai cursor');
  const env = { platform: 'win-amd64', cp: '312', torch: '2.10.0', cuda: '128', cap: 8.9, triton: '3.6' };
  for (const name of ['sageattention', 'flash-attn', 'nunchaku']) {
    const wheel = name.replace('-', '_') + '-1.2.1+cu12.8torch2.10-cp312-cp312-win_amd64.whl';
    assert.ok(matchWheel(name, wheel, env));
    for (const e of [{ cuda: '130' }, { cp: '313' }, { torch: '2.11.0' }, { cap: 7.5 }, { platform: 'win32' }])
      assert.equal(matchWheel(name, wheel, { ...env, ...e }), false);
  }
  assert.ok(matchWheel('triton-windows', 'triton_windows-3.6.1-cp312-cp312-win_amd64.whl', env));
  assert.equal(matchWheel('triton-windows', 'triton_windows-3.7.0-cp312-cp312-win_amd64.whl', env), false);
  const buf = Buffer.from('test wheel'),
    digest = createHash('sha256').update(buf).digest('hex');
  const filename = 'insightface-2.2-py3-none-any.whl';
  let broken = false,
    failImport = false;
  const request = async (u) => {
    if (u.includes('/releases?') && (u.includes('SageAttention') || u.includes('/flash-attention/'))) {
      const repo = u.split('repos/')[1].split('/releases')[0];
      const name =
        (u.includes('SageAttention') ? 'sageattention' : 'flash_attn') +
        '-2.3.1+cu128torch2.10-cp312-cp312-win_amd64.whl';
      return json([
        {
          assets: [
            {
              name,
              digest: 'sha256:' + digest,
              browser_download_url: 'https://github.com/' + repo + '/releases/download/test/' + name,
              size: buf.length,
            },
          ],
        },
      ]);
    }
    if (u.endsWith('/insightface/json'))
      return json({
        releases: {
          2.2: [
            {
              filename,
              url: 'https://files.pythonhosted.org/pkg/' + filename,
              digests: { sha256: digest },
              size: buf.length,
            },
          ],
        },
      });
    if (u.endsWith('.whl')) return new Response(broken ? Buffer.alloc(buf.length) : buf);
    return json([]);
  };
  let pipCalls = 0;
  const fake = async (exe, args) => {
    assert.equal(exe, cfg.pythonExe);
    assert.ok(args.includes('-I') && args.includes('-B'));
    if (args.includes('-S')) return { stdout: JSON.stringify(['cpython', 3, 12, 'win-amd64', false]) };
    if (args.includes('pip')) {
      pipCalls++;
      assert.ok(args.includes('--no-deps') && args.includes('--no-index'));
      const target = args[args.indexOf('--target') + 1];
      assert.ok(target.startsWith(data + path.sep));
      file(path.join(target, 'insightface', '__init__.py'));
    } else if (failImport) throw Error('failed import');
    return { stdout: '' };
  };
  const manager = acceleratorManager(cfg, data, request, fake);
  async function offer() {
    const r = await manager.scan(8.9);
    assert.equal(r.rows.length, 5);
    return r.rows.find((x) => x.name === 'insightface').id;
  }
  broken = true;
  await assert.rejects(manager.install(await offer()), /校验/);
  assert.equal(pipCalls, 0);
  broken = false;
  failImport = true;
  await assert.rejects(manager.install(await offer()), /隔离/);
  assert.deepEqual(manager.list(), []);
  failImport = false;
  const id = await offer();
  await manager.install(id);
  assert.equal(manager.list()[0].filename, filename);
  await assert.rejects(manager.install(id), /重新匹配/);
  const args = ['-s', path.join(dir, 'main.py'), '--listen', '127.0.0.1'];
  const boot = await launchOverlay(cfg, data, args, fake);
  assert.equal(boot[1], '-c');
  assert.equal(boot[4], args[1]);
  assert.equal(args.length, 4);
  manager.disable('all');
  assert.deepEqual(await launchOverlay(cfg, data, args, fake), args);
  const plan = (await manager.scan(8.9)).rows;
  const flash = plan.find((x) => x.name === 'flash-attn').id,
    sage = plan.find((x) => x.name === 'sageattention').id;
  await manager.install(flash);
  assert.equal((await launchOverlay(cfg, data, args, fake)).at(-1), '--use-flash-attention');
  await assert.rejects(manager.install(sage), /互斥/);
  manager.disable('flash-attn');
  await manager.install(sage);
  assert.equal((await launchOverlay(cfg, data, args, fake)).at(-1), '--use-sage-attention');
  assert.ok(
    !(await launchOverlay(cfg, data, [...args, '--use-pytorch-cross-attention'], fake)).includes(
      '--use-sage-attention',
    ),
  );
  manager.disable('all');
  assert.equal(fs.existsSync(path.join(py, 'Lib', 'site-packages', 'insightface')), false);
  console.log('PASS wheel tags, corrupt package refusal, isolated pip/import, child launch and disable (mock)');
  const backup = snapshots(data, cfg),
    check = () => {};
  const record = await backup.take('inventory');
  await assert.rejects(backup.activate(record.id, check), /完整快照/);
  const row = await backup.take('test', true, true);
  file(path.join(dir, 'main.py'), 'new core');
  await assert.rejects(
    backup.activate(row.id, () => {
      throw Error('busy');
    }),
    /busy/,
  );
  assert.equal(activeRuntime(data, cfg), null);
  await backup.activate(row.id, check);
  const live = activeRuntime(data, cfg);
  assert.ok(live.valid);
  assert.notEqual(live.py, cfg.pythonExe);
  assert.equal(read(path.join(live.dir, 'main.py')), 'old core');
  assert.equal(read(path.join(dir, 'main.py')), 'new core');
  for (const p of ['.env', 'user', 'models', 'input', 'output'])
    assert.equal(fs.existsSync(path.join(live.dir, p)), false);
  assert.equal(read(path.join(live.dir, 'custom_nodes', 'Example', 'node.py')), 'fixture');
  await backup.activate('original', check);
  assert.equal(activeRuntime(data, cfg), null);
  file(path.join(live.dir, '..', '..', '..', row.id, 'core', 'main.py'), 'changed');
  await assert.rejects(backup.activate(row.id, check), /已变化/);
  assert.equal(activeRuntime(data, cfg), null);
  console.log('PASS separate core copy, preserved data, idle check, reset, tamper refusal');
  const w = new CustomWorkflowStore(data);
  const graph = {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'my/sub.safetensors' } },
    2: { class_type: 'KSampler', inputs: { steps: 22, seed: 0, sampler_name: 'euler', cfg: 4 } },
    3: { class_type: 'LoadImage', inputs: { image: 'personal.png' } },
  };
  const wf = w.upsert({ label: 'test', kind: 'image', promptGraph: graph });
  const nodes = [
    {
      id: 'n1',
      kind: 'image',
      x: 1,
      y: 2,
      title: 'image',
      modelPreset: wf.presetId,
      mediaUrl: '/media/private.jpg',
      advanced: { workflowValues: { [wf.presetId]: { '2.steps': 22 } }, max_tokens: 512 },
      prompt: 'n2',
      groupId: 'g1',
      shotLink: { script: 'n2', shot: 'n1' },
      status: 'running',
    },
    { id: 'n2', kind: 'video', title: 'video', modelPreset: 'api:channel:specific', x: 10, y: 10 },
  ];
  const current = {
    projectId: 'myproj',
    projectName: 'copy',
    activeCanvasId: 'ca',
    canvases: [
      {
        id: 'ca',
        nodes,
        edges: [{ id: 'e1', sourceId: 'n1', targetId: 'n2', role: 'first_frame' }],
        groups: [{ id: 'g1', title: 'name', nodeIds: ['n1', 'n2'] }],
      },
    ],
  };
  const a = {
    dataDir: data,
    db: {
      project: current,
      otherProjects: [],
      assets: [
        { id: 'asset1', recipeId: 'job-a' },
        { id: 'asset2', recipeId: 'job-missing' },
      ],
    },
    currentProjectId() {
      return 'myproj';
    },
    save() {},
  };
  const handlers = {};
  projects(
    { locals: {}, get() {} },
    (k, fn) => (handlers[k] = fn),
    () => {},
    a,
    w,
    null,
  );
  const exported = await handlers['recipe-export']({ id: 'myproj' });
  assert.equal(exported.workflows.length, 1);
  assert.doesNotMatch(JSON.stringify(exported), /personal.png|private.jpg|channel:specific/);
  const preview = handlers['recipe-import']({ recipe: exported });
  assert.equal(preview.nodes, 2);
  assert.equal(preview.missing, 2);
  assert.equal(a.db.otherProjects.length, 0);
  const invalid = structuredClone(exported);
  invalid.project.canvases[0].edges[0].targetId = 'missing';
  assert.throws(() => parseRecipe(invalid), /失效/);
  const result = handlers['recipe-import']({ recipe: exported, confirm: true });
  const p = a.db.otherProjects[0],
    c = p.canvases[0],
    n = c.nodes[0];
  assert.equal(p.projectId, result.id);
  assert.notEqual(p.projectId, 'myproj');
  assert.notEqual(n.id, 'n1');
  assert.notEqual(n.modelPreset, wf.presetId);
  assert.equal(n.status, 'idle');
  assert.equal(n.advanced.max_tokens, 512);
  assert.equal(n.advanced.workflowValues[n.modelPreset]['2.steps'], 22);
  assert.equal(n.prompt, nodes[0].prompt);
  assert.equal(n.shotLink.shot, 'n1');
  assert.equal(n.shotLink.script, c.nodes[1].id);
  assert.equal(n.groupId, c.groups[0].id);
  assert.notEqual(n.groupId, 'g1');
  const originalCount = w.workflows.length;
  a.save = () => {
    throw Error('simulated write error');
  };
  assert.throws(() => handlers['recipe-import']({ recipe: exported, confirm: true }), /simulated/);
  assert.equal(a.db.otherProjects.length, 1);
  assert.equal(new CustomWorkflowStore(data).workflows.length, originalCount);
  assert.match(c.nodes[1].brief, /商业/);
  assert.equal(c.groups[0].nodeIds[0], n.id);
  assert.equal(c.edges[0].sourceId, n.id);
  assert.equal(c.edges[0].role, 'first_frame');
  assert.equal(a.db.project, current);
  assert.equal(nodes[0].status, 'running');
  assert.equal(w.getByIdOrPreset(wf.presetId).promptGraph[3].inputs.image, 'personal.png');
  console.log(
    'PASS recipe preview, privacy, independent copy, prompt, group, role, controls and original workflow',
  );
  const spec = { kind: 'image', modelPreset: wf.presetId, steps: 10, seed: 1, loraName: 'lora-test.safetensors' };
  file(path.join(data, 'recipes', 'job-a.json'), JSON.stringify({ spec, compiled: { prompt: graph } }));
  const r = await handlers['asset-parameters']({ ids: ['asset1', 'asset2'] });
  assert.equal(r.rows.asset1.recorded, true);
  assert.equal(r.rows.asset2.recorded, false);
  assert.equal(r.rows.asset1.steps, 22);
  assert.equal(r.rows.asset1.seed, 0);
  assert.equal(r.rows.asset1.checkpoint, 'sub.safetensors');
  assert.equal(r.rows.asset1.workflow, 'test');
  assert.deepEqual(generationSummary({ modelPreset: 'api:channel:model', duration: 30 }), {
    model: 'model',
    duration: 30,
  });
  console.log(
    'PASS asset parameters from compiled graph, zero seed, missing record and commercial channel exclusion',
  );
} finally {
  if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('qiyu-extras-'))
    fs.rmSync(root, { recursive: true, force: true });
}
