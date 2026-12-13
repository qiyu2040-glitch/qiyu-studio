import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { STUDIO_CONFIG } from '../src/config.js';
import { fitControlImageToAspect } from '../src/mediaPreview.js';
import { buildImageApiPrompt, buildVideoApiPrompt } from '../src/workflowBuilder.js';
import { gallery } from '../src/gallery.js';
import { AssetStore } from '../src/assetStore.js';
import {
  CustomWorkflowStore,
  buildStarterWorkflowForModel,
  remapGraphModels,
} from '../src/customWorkflowStore.js';
import { installV2 } from '../src/studioV2.js';
import { direct } from '../src/director.js';
import { ComfyBridge } from '../src/comfyBridge.js';
import { TTS_VOICES, synthesizeVoiceover } from '../src/ttsService.js';
import { applyControls } from '../src/workflowControls.js';
import { estimate, summarizeEtaAccuracy } from '../../web/src/queueEstimate.ts';
import { suggestShotBindings, buildProjectContextSummary } from '../../web/src/projectContext.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qy-upg-'));

async function startServer(handlerOrApp) {
  const server = typeof handlerOrApp.listen === 'function'
    ? handlerOrApp.listen(0, '127.0.0.1')
    : http.createServer(handlerOrApp).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  return { server, url: `http://127.0.0.1:${port}` };
}

try {
  // =========================================================================
  // 1. Depth / Control Image Aspect-Preserving Padding (no head/toe crop)
  // =========================================================================
  const tallW = 180;
  const tallH = 320;
  const rawBuf = Buffer.alloc(tallW * tallH * 3, 0);
  // Paint bright white head band at y=0..9 and bright green feet band at y=310..319
  for (let y = 0; y < tallH; y++) {
    for (let x = 60; x < 120; x++) {
      const idx = (y * tallW + x) * 3;
      if (y < 10) {
        rawBuf[idx] = 255; rawBuf[idx + 1] = 255; rawBuf[idx + 2] = 255;
      } else if (y >= tallH - 10) {
        rawBuf[idx] = 0; rawBuf[idx + 1] = 255; rawBuf[idx + 2] = 0;
      } else if (x >= 80 && x < 100) {
        rawBuf[idx] = 180; rawBuf[idx + 1] = 180; rawBuf[idx + 2] = 180;
      }
    }
  }
  const tallPath = path.join(root, 'tall-depth.png');
  await sharp(rawBuf, { raw: { width: tallW, height: tallH, channels: 3 } }).png().toFile(tallPath);

  for (const [tw, th] of [[512, 512], [640, 360]]) {
    const fitted = await fitControlImageToAspect(tallPath, tw, th);
    assert.equal(fitted.width, tw);
    assert.equal(fitted.height, th);
    assert.equal(fitted.padded, true);
    const { data, info } = await sharp(fitted.buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, tw);
    assert.equal(info.height, th);
    // Center column top (head) and bottom (feet) must be preserved
    const cx = Math.floor(tw / 2);
    const headIdx = (2 * tw + cx) * 3;
    const feetIdx = ((th - 3) * tw + cx) * 3;
    assert.ok(data[headIdx] > 180 && data[headIdx + 1] > 180 && data[headIdx + 2] > 180, `head preserved in ${tw}x${th}`);
    assert.ok(data[feetIdx + 1] > 180 && data[feetIdx] < 80, `feet preserved in ${tw}x${th}`);
    // Left and right padding borders must be pure black
    const leftPad = (Math.floor(th / 2) * tw + 2) * 3;
    const rightPad = (Math.floor(th / 2) * tw + (tw - 3)) * 3;
    assert.equal(data[leftPad] + data[leftPad + 1] + data[leftPad + 2], 0, `left black pad in ${tw}x${th}`);
    assert.equal(data[rightPad] + data[rightPad + 1] + data[rightPad + 2], 0, `right black pad in ${tw}x${th}`);
  }
  const mossPrompt = buildImageApiPrompt({
    modelPreset: 'moss-sft-int8',
    prompt: 'full body portrait',
    depthMapComfyName: 'depth.png',
    aspect: '16:9',
    resolution: '1K',
  });
  assert.equal(mossPrompt.prompt['26'].inputs.crop, 'disabled');
  const h3CtrlPrompt = buildVideoApiPrompt({
    prompt: 'action shot',
    controlImageComfyName: 'ctrl.png',
    aspect: '1:1',
    resolution: '544P',
  });
  assert.equal(h3CtrlPrompt.prompt['52'].inputs.crop, 'disabled');
  console.log('PASS 1/9 depth/control aspect-preserving padding & crop=disabled');

  // =========================================================================
  // 2. Gallery Batch Supplement (/api/v2/gallery/attach-batch)
  // =========================================================================
  const galRoot = path.join(root, 'gal-data');
  fs.mkdirSync(path.join(galRoot, 'gallery'), { recursive: true });
  const galEntries = [
    { id: 'anime:1', title: '樱花少女', cn: '樱花少女', en: 'sakura girl', angle: '', group: '动漫', category: '角色', bucket: '二次元', flags: [], source: 'test', views: [] },
    { id: 'anime:2', title: '机甲战士', cn: '机甲战士', en: 'mecha', angle: '', group: '动漫', category: '角色', bucket: '二次元', flags: [], source: 'test', views: [] },
    { id: 'anime:3', title: '赛博猫娘', cn: '赛博猫娘', en: 'cyber cat', angle: '', group: '动漫', category: '角色', bucket: '二次元', flags: [], source: 'test', views: [] },
    { id: 'anime:4', title: '水墨剑客', cn: '水墨剑客', en: 'ink swordsman', angle: '', group: '动漫', category: '角色', bucket: '二次元', flags: [], source: 'test', views: [] },
  ];
  fs.writeFileSync(
    path.join(galRoot, 'gallery', 'index.json'),
    JSON.stringify({ summary: { records: 4, local: 0, pictures: 0 }, entries: galEntries })
  );
  const galApp = express();
  galApp.use(express.json());
  gallery(galApp, { dataDir: galRoot }, {});
  const galSrv = await startServer(galApp);
  try {
    const imgA = await sharp({ create: { width: 400, height: 600, channels: 3, background: '#ff88aa' } }).png().toBuffer();
    const imgB = await sharp({ create: { width: 500, height: 500, channels: 3, background: '#3388ff' } }).jpeg().toBuffer();
    const imgC = await sharp({ create: { width: 320, height: 480, channels: 3, background: '#33cc88' } }).webp().toBuffer();
    const fd = new FormData();
    fd.append('bucket', '二次元');
    fd.append('ids', JSON.stringify(['anime:3', 'anime:4']));
    fd.append('files', new Blob([imgA]), '樱花少女.png'); // match by title
    fd.append('files', new Blob([imgB]), '2.jpg'); // match by ID tail
    fd.append('files', new Blob([imgC]), 'arbitrary_name.webp'); // sequential fallback -> anime:3
    fd.append('files', new Blob([Buffer.from('not-an-image')]), 'broken.png'); // invalid -> skipped
    const resp = await fetch(galSrv.url + '/api/v2/gallery/attach-batch', { method: 'POST', body: fd });
    assert.equal(resp.status, 200);
    const resJson = await resp.json();
    assert.equal(resJson.count, 3);
    assert.equal(resJson.skipped.length, 1);
    assert.deepEqual(resJson.attached.map((x) => x.id).sort(), ['anime:1', 'anime:2', 'anime:3']);
    const listResp = await (await fetch(galSrv.url + '/api/v2/gallery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: '二次元' }),
    })).json();
    assert.equal(listResp.items.filter((x) => x.personal && x.views.length === 1).length, 3);
    assert.equal(listResp.summary.local, 3);
  } finally {
    galSrv.server.close();
  }
  console.log('PASS 2/9 gallery batch attach (title/id/sequential match + corrupt skip)');

  // =========================================================================
  // 3 & 4. Native Workflow UI Layout Sync Round-Trip + Plugin Pip Snapshot/Diff
  // =========================================================================
  const pushedFiles = new Map();
  const mockComfyUi = {
    last_node_id: 99,
    last_link_id: 2,
    nodes: [
      {
        id: 1,
        type: 'CheckpointLoaderSimple',
        pos: [120, 140],
        size: [315, 98],
        widgets_values: ['demo.safetensors'],
        outputs: [{ name: 'MODEL', type: 'MODEL', links: [1] }],
      },
      {
        id: 2,
        type: 'KSampler',
        pos: [520, 180],
        size: [315, 262],
        inputs: [{ name: 'model', type: 'MODEL', link: 1 }],
        outputs: [{ name: 'LATENT', type: 'LATENT', links: [2] }],
        widgets_values: [42, 'fixed', 20, 7.0, 'euler', 'normal', 1.0],
      },
      {
        id: 3,
        type: 'SaveImage',
        pos: [920, 180],
        size: [315, 270],
        inputs: [{ name: 'images', type: 'IMAGE', link: 2 }],
        widgets_values: ['ComfyUI'],
      },
      {
        id: 99,
        type: 'Note',
        pos: [120, 320],
        size: [280, 120],
        widgets_values: ['主采样参数注释不可丢失'],
      },
    ],
    links: [
      [1, 1, 0, 2, 0, 'MODEL'],
      [2, 2, 0, 3, 0, 'LATENT'],
    ],
    groups: [{ title: '主采样区', bounding: [100, 100, 1180, 400], color: '#3f789e' }],
  };
  const objectInfoMap = {
    CheckpointLoaderSimple: { input: { required: { ckpt_name: [['demo.safetensors']] } } },
    KSampler: {
      input: {
        required: {
          model: ['MODEL'],
          seed: ['INT', { default: 0 }],
          steps: ['INT', { default: 20 }],
          cfg: ['FLOAT', { default: 7.0 }],
          sampler_name: [['euler', 'dpmpp_2m']],
          scheduler: [['normal', 'karras']],
          denoise: ['FLOAT', { default: 1.0 }],
        },
      },
    },
    SaveImage: { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING', { default: 'ComfyUI' }] } } },
  };
  const mockComfySrv = await startServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname.startsWith('/object_info/')) {
      const cls = decodeURIComponent(u.pathname.slice('/object_info/'.length));
      if (objectInfoMap[cls]) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ [cls]: objectInfoMap[cls] }));
        return;
      }
      res.writeHead(404).end('{}');
      return;
    }
    if (u.pathname.startsWith('/api/userdata/') && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const key = decodeURIComponent(u.pathname.slice('/api/userdata/'.length));
        pushedFiles.set(key, JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    res.writeHead(404).end('{}');
  });

  const v2Root = path.join(root, 'v2-data');
  fs.mkdirSync(path.join(v2Root, 'custom_nodes'), { recursive: true });
  const aStore = new AssetStore(v2Root);
  const wStore = new CustomWorkflowStore(v2Root);
  const baseApi = {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'demo.safetensors' } },
    2: { class_type: 'KSampler', inputs: { model: ['1', 0], seed: 1, steps: 12, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise: 1 } },
    3: { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: 'ComfyUI' } },
  };
  const wfSummary = wStore.upsert({ kind: 'image', label: 'LayoutSyncQA', promptGraph: baseApi });
  assert.equal(wfSummary.hasUiLayout, false);

  const mockBridge = {
    connected: true,
    mode: 'local',
    baseUrl: mockComfySrv.url,
    getRequestHeaders: () => ({}),
    listRemoteWorkflows: async () => [{ path: 'layout-demo.json' }],
    fetchRemoteWorkflow: async () => structuredClone(mockComfyUi),
  };
  const v2App = express();
  v2App.use(express.json());
  installV2(v2App, aStore, { jobs: [], running: false }, mockBridge, wStore, { ...STUDIO_CONFIG, comfyDir: v2Root }, multer({ dest: v2Root }));
  const v2Srv = await startServer(v2App);
  const postV2 = async (route, body) => {
    const isForm = body instanceof FormData;
    const r = await fetch(v2Srv.url + '/api/v2/' + route, {
      method: 'POST',
      headers: { origin: v2Srv.url, 'X-Qiyu-Studio': '2', ...(isForm ? {} : { 'Content-Type': 'application/json' }) },
      body: isForm ? body : JSON.stringify(body),
    });
    const json = await r.json();
    assert.equal(r.ok, true, `v2/${route} failed: ${JSON.stringify(json)}`);
    return json;
  };
  try {
    // 3. Pull UI workflow -> preserve pos/groups/Note -> mutate steps -> push -> verify layout intact!
    const prev = await postV2('sync', { action: 'preview', id: wfSummary.presetId, remote: 'layout-demo.json' });
    const pullRes = await postV2('sync', { action: 'pull', id: wfSummary.presetId, remote: 'layout-demo.json', revision: prev.revision });
    assert.equal(pullRes.preservedLayout, true);
    const updatedSummary = wStore.list().find((x) => x.id === wfSummary.id);
    assert.equal(updatedSummary.hasUiLayout, true);
    assert.equal('uiGraph' in updatedSummary, false, 'summary must stay lean without uiGraph');

    // Update steps in promptGraph (like user tweaking steps in Qiyu Studio), then push back to ComfyUI
    const rec = wStore.getByIdOrPreset(wfSummary.id);
    rec.promptGraph['2'].inputs.steps = 36;
    const pushRes = await postV2('sync', { action: 'push', id: wfSummary.presetId });
    assert.equal(pushRes.preservedLayout, true);
    const pushed = pushedFiles.get('workflows/' + pushRes.file);
    assert.ok(pushed, 'pushed UI workflow received by ComfyUI');
    assert.deepEqual(pushed.groups[0].title, '主采样区');
    const ksNode = pushed.nodes.find((n) => n.id === 2);
    assert.deepEqual(ksNode.pos, [520, 180]);
    assert.equal(ksNode.widgets_values[2], 36, 'steps synced into widgets_values[2]');
    const noteNode = pushed.nodes.find((n) => n.id === 99);
    assert.equal(noteNode.widgets_values[0], '主采样参数注释不可丢失');

    // Undo restores previous version (without uiGraph, steps=12)
    await postV2('sync', { action: 'undo', id: wfSummary.presetId });
    assert.equal(wStore.getByIdOrPreset(wfSummary.id).promptGraph['2'].inputs.steps, 12);
    assert.equal(Boolean(wStore.getByIdOrPreset(wfSummary.id).uiGraph), false);
    console.log('PASS 3/9 native workflow UI layout round-trip (pos/groups/Note + widget sync + undo)');

    // 4. Plugin install/rollback Python env snapshot + diff detection (offline, non-destructive)
    mockBridge.connected = false; // plugin install/rollback requires local ComfyUI stopped
    const pluginZip = path.join(root, 'demo-plugin.zip');
    execFileSync(
      STUDIO_CONFIG.pythonExe,
      [
        '-c',
        'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("demo_ext/__init__.py","NODE_CLASS_MAPPINGS={}"); z.writestr("demo_ext/requirements.txt","torch>=2.0\\npip-fake-test-pkg==1.0\\n"); z.close()',
        pluginZip,
      ],
      { windowsHide: true }
    );
    const fdInspect = new FormData();
    fdInspect.append('name', 'demo_ext');
    fdInspect.append('action', 'inspect');
    fdInspect.append('file', new Blob([fs.readFileSync(pluginZip)]), 'demo-plugin.zip');
    const info = await postV2('plugin', fdInspect);
    assert.equal(info.files, 2);
    const fdInstall = new FormData();
    fdInstall.append('name', 'demo_ext');
    fdInstall.append('action', 'install');
    fdInstall.append('sha', info.sha);
    fdInstall.append('file', new Blob([fs.readFileSync(pluginZip)]), 'demo-plugin.zip');
    const instRes = await postV2('plugin', fdInstall);
    assert.ok(instRes.snapshotCount > 0, 'captured python package snapshot');
    assert.ok(instRes.requirements.includes('pip-fake-test-pkg'));

    // Locate snapshot file and simulate a non-protected installed package appearing after install (without touching real pip!)
    const rbDir = path.join(v2Root, '.qiyu-rollback', 'demo_ext');
    const stepDir = path.join(rbDir, fs.readdirSync(rbDir)[0]);
    const snapPath = path.join(stepDir, 'pip-snapshot.json');
    const metaPath = path.join(stepDir, 'meta.json');
    const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    const protectedSet = new Set(['torch', 'torchvision', 'torchaudio', 'numpy', 'pillow', 'aiohttp', 'comfy', 'comfyui', 'pip', 'setuptools', 'wheel', 'safetensors', 'transformers', 'accelerate', 'einops', 'scipy', 'tqdm', 'pyyaml', 'packaging', 'requests', 'urllib3', 'typing-extensions', 'pydantic']);
    const candidatePkg = Object.keys(snap).find((k) => !protectedSet.has(k));
    if (candidatePkg) {
      delete snap[candidatePkg];
      delete snap['pip']; // protected: must NOT appear in pluginAdded!
      fs.writeFileSync(snapPath, JSON.stringify(snap));
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      meta.requirements.push(candidatePkg, 'pip');
      fs.writeFileSync(metaPath, JSON.stringify(meta));
    }
    const rbRes = await postV2('rollback', { name: 'demo_ext', action: 'rollback', cleanupEnv: false });
    assert.equal(rbRes.pythonDiff.hasSnapshot, true);
    if (candidatePkg) {
      assert.ok(rbRes.pythonDiff.pluginAdded.includes(candidatePkg), 'detected plugin-added non-protected package');
      assert.ok(!rbRes.pythonDiff.pluginAdded.includes('pip'), 'protected package excluded from cleanup');
      assert.ok(rbRes.pythonDiff.uninstallCommand.includes(candidatePkg), 'generated uninstall command');
    }
    assert.equal(fs.existsSync(path.join(v2Root, 'custom_nodes', 'demo_ext')), false);
    console.log('PASS 4/9 plugin install/rollback Python snapshot, diff & core-package protection');
  } finally {
    v2Srv.server.close();
    mockComfySrv.server.close();
  }

  // =========================================================================
  // 5. Director Bilingual & H3 Auto-Normalization (no unnecessary fallback)
  // =========================================================================
  const h3AutoWrapped = await direct(
    { kind: 'video', modelPreset: 'h3-fl2va-turbo8', duration: 5, nativeAudio: false, prompt: '九天之上凝聚出一把巨剑向下坠去' },
    async () => ({
      provider: 'mock-llm',
      text: '```text\n低机位仰视，云层翻卷，炽白碎光在九天苍穹中聚拢化作巨剑轮廓，0-2秒剑锋凝实并折射冷冽逆光，2-5秒巨剑猛然向下砸下划破云海，镜头高速下摇跟拍，拖出长长流痕。\n```',
    })
  );
  assert.equal(h3AutoWrapped.provider, 'mock-llm', 'plain visual prose auto-wrapped into H3 format without fallback');
  assert.match(h3AutoWrapped.enhanced, /integrated_multimodal_description:/);
  assert.match(h3AutoWrapped.enhanced, /overall_soundscape:\s*N\/A/);
  assert.match(h3AutoWrapped.enhanced, /non_diegetic_music:\s*N\/A/);

  const h3MuteNormalized = await direct(
    { kind: 'video', modelPreset: 'h3-fl2va-turbo8', duration: 5, nativeAudio: false, prompt: '雨夜街头霓虹闪烁' },
    async () => ({
      provider: 'mock-llm',
      text: 'integrated_multimodal_description:\n[Shot 1] 低角度中景缓推，湿漉沥青路面清晰反射霓虹冷暖光影，细雨斜织在前景灯光中拉出微弱光晕，镜头沿街角缓慢跟拍直至停稳。\noverall_soundscape: 轻微雨声与远处车流\nnon_diegetic_music: 氛围合成器',
    })
  );
  assert.equal(h3MuteNormalized.provider, 'mock-llm', 'mute H3 auto-normalized instead of falling back');
  assert.match(h3MuteNormalized.enhanced, /overall_soundscape:\s*N\/A\s*\nnon_diegetic_music:\s*N\/A/);

  const oppositeFallback = await direct(
    { kind: 'image', prompt: '九天之上凝聚出一把巨剑向下坠去' },
    async () => ({
      provider: 'mock-llm',
      text: '低机位仰视构图，巨剑缓缓凝聚并腾空升起冲向云霄，逆光洒在冷峻金属质感表面。',
    })
  );
  assert.equal(oppositeFallback.provider, '本地镜头规则', 'contradictory upward motion still safely rejected');
  console.log('PASS 5/9 director H3 auto-wrap, mute normalization, synonym & safety guards');

  // =========================================================================
  // 6. Queue ETA Error Tracking & Rolling Bias Calibration
  // =========================================================================
  const baseJob = { kind: 'video', modelPreset: 'h3-fl2va-turbo8', renderMode: 't2v', workload: '544P' };
  const etaJobs = [
    { ...baseJob, id: 'c1', status: 'completed', estimatedSec: 100, elapsedSec: 120 },
    { ...baseJob, id: 'c2', status: 'completed', estimatedSec: 100, elapsedSec: 130 },
    { ...baseJob, id: 'c3', status: 'completed', estimatedSec: 100, elapsedSec: 125 },
    { ...baseJob, id: 'r1', status: 'running', progress: 50, startedAt: 1000 },
  ];
  const acc = summarizeEtaAccuracy(etaJobs);
  assert.equal(acc.samples, 3);
  assert.equal(acc.biasFactor, 1.25);
  assert.equal(acc.meanAbsErrorSec, 25);
  // Without bias, 50% progress at 40s age => projected 80s (remaining 40s); with median 125s & bias 1.25, remaining is calibrated upward
  const etaStr = estimate(etaJobs, 41000);
  assert.match(etaStr, /预计剩余约/);
  // Extract predicted remaining seconds to confirm bias-calibrated > raw uncalibrated 40s
  const mSec = etaStr.match(/约 (\d+) 秒/);
  assert.ok(mSec && Number(mSec[1]) > 45, `calibrated ETA (${etaStr}) adjusts for historical slowness`);
  console.log('PASS 6/9 queue ETA accuracy telemetry & rolling bias calibration');

  // =========================================================================
  // 7. 65-Item Long Custom Workflow List & Persistence
  // =========================================================================
  const longWRoot = path.join(root, 'wf65');
  const longW = new CustomWorkflowStore(longWRoot);
  for (let i = 1; i <= 65; i++) {
    longW.upsert({
      kind: i % 3 === 0 ? 'video' : 'image',
      label: `批量测试工作流_${String(i).padStart(2, '0')}`,
      promptGraph: baseApi,
    });
  }
  const listed65 = longW.list();
  assert.equal(listed65.length, 65);
  assert.ok(listed65.every((x) => !('promptGraph' in x) && !('uiGraph' in x)));
  // Reload from disk and verify intact
  const reloadedW = new CustomWorkflowStore(longWRoot);
  assert.equal(reloadedW.list().length, 65);
  assert.equal(reloadedW.remove(listed65[0].id, true), true);
  assert.equal(reloadedW.list().length, 64);
  console.log('PASS 7/9 65-item long custom workflow list, lean summary & disk persistence');

  // =========================================================================
  // 8. Cloud ComfyUI Integration (Auth, cudaMallocAsync VRAM, Remote Discovery, Zero-Upload)
  // =========================================================================
  const CLOUD_TOKEN = 'cloud-secret-42';
  const cloudObjectInfo = {
    CheckpointLoaderSimple: { input: { required: { ckpt_name: [['flux1-dev-fp8.safetensors', 'juggernautXL.safetensors']] } } },
    UNETLoader: { input: { required: { unet_name: [['z_image_turbo_bf16.safetensors']] } } },
    UnetLoaderGGUF: { input: { required: { unet_name: [['qwen-image-Q8_0.gguf']] } } },
    CLIPLoader: { input: { required: { clip_name: [['qwen_2.5_vl_7b_fp8_scaled.safetensors', 't5xxl_fp8_e4m3fn.safetensors']] } } },
    VAELoader: { input: { required: { vae_name: [['ae.safetensors']] } } },
  };
  const cloudSrv = await startServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${CLOUD_TOKEN}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/system_stats') {
      const GB = 1024 * 1024 * 1024;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        system: { comfyui_version: '0.47.0' },
        devices: [{
          name: 'cuda:0 NVIDIA GeForce RTX 4090 D : cudaMallocAsync',
          vram_total: 48 * GB,
          vram_free: Math.round(0.5 * GB),
          torch_vram_total: 47 * GB,
          torch_vram_free: Math.round(46.5 * GB),
        }],
      }));
      return;
    }
    if (u.pathname.startsWith('/object_info/')) {
      const cls = decodeURIComponent(u.pathname.slice('/object_info/'.length));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(cloudObjectInfo[cls] ? { [cls]: cloudObjectInfo[cls] } : {}));
      return;
    }
    if (u.pathname === '/api/userdata' && u.searchParams.get('dir') === 'workflows') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(['cloud_flux.json']));
      return;
    }
    if (u.pathname === '/api/userdata/workflows%2Fcloud_flux.json' || decodeURIComponent(u.pathname) === '/api/userdata/workflows/cloud_flux.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(baseApi));
      return;
    }
    res.writeHead(404).end('{}');
  });
  try {
    const cloudDataDir = path.join(root, 'cloud-bridge');
    fs.mkdirSync(cloudDataDir, { recursive: true });
    const bridge = new ComfyBridge({
      projectRoot: STUDIO_CONFIG.projectRoot,
      mediaDir: cloudDataDir,
      dataDir: cloudDataDir,
      broadcast: () => {},
    });
    // Reject wrong token
    const badAuth = await bridge.testProfile({ url: cloudSrv.url, authType: 'bearer', authToken: 'wrong' });
    assert.equal(badAuth.ok, false);
    // Succeed with right token & verify cudaMallocAsync VRAM calculation (47GB free, not 0.5GB!)
    const okAuth = await bridge.testProfile({ url: cloudSrv.url, authType: 'bearer', authToken: CLOUD_TOKEN });
    assert.equal(okAuth.ok, true);
    assert.equal(okAuth.remoteGpu.name, 'NVIDIA GeForce RTX 4090 D');
    assert.ok(okAuth.remoteGpu.vramFreeMB >= 47000, `cudaMallocAsync effective free VRAM=${okAuth.remoteGpu.vramFreeMB}MB`);
    assert.equal(okAuth.totalPrimaryModels, 4);

    // Save & activate cloud profile, discover remote workflows & generate zero-upload starter workflow
    const prof = bridge.saveProfile({ name: '仙宫云 QA', mode: 'cloud', url: cloudSrv.url, authType: 'bearer', authToken: CLOUD_TOKEN });
    const active = await bridge.activateProfile(prof.id);
    assert.equal(active.connected, true);
    assert.equal(active.mode, 'cloud');
    const remoteFiles = await bridge.listRemoteWorkflows();
    assert.equal(remoteFiles.length, 1);
    const fetched = await bridge.fetchRemoteWorkflow(remoteFiles[0].path);
    assert.equal(fetched['1'].class_type, 'CheckpointLoaderSimple');
    const starter = buildStarterWorkflowForModel({
      modelType: 'checkpoint',
      modelName: 'flux1-dev-fp8.safetensors',
      availableModels: bridge.availableModels,
      isCloud: true,
    });
    assert.equal(starter.promptGraph['1'].inputs.ckpt_name, 'flux1-dev-fp8.safetensors');
    const remapTarget = { '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'win\\sub\\flux1-dev-fp8.safetensors' } } };
    const remapped = remapGraphModels(remapTarget, bridge.availableModels);
    assert.equal(remapped.length, 1);
    assert.equal(remapTarget['1'].inputs.ckpt_name, 'flux1-dev-fp8.safetensors');
    bridge.closeWebSocket();
  } finally {
    cloudSrv.server.close();
  }
  console.log('PASS 8/9 cloud ComfyUI auth, cudaMallocAsync VRAM, remote discovery & zero-upload workflow');

  // =========================================================================
  // 9. AI Voiceover (TTS) Multi-Voice Verification
  // =========================================================================
  assert.ok(Array.isArray(TTS_VOICES) && TTS_VOICES.length >= 8, 'multiple TTS voices configured');
  const ttsDir = path.join(root, 'tts-out');
  fs.mkdirSync(ttsDir, { recursive: true });
  const v1 = await synthesizeVoiceover({ text: '弃淤画布语音验证测试。', voice: TTS_VOICES[0].id, outDir: ttsDir });
  const v2 = await synthesizeVoiceover({ text: '弃淤画布语音验证测试。', voice: TTS_VOICES[1].id, outDir: ttsDir });
  assert.ok(fs.existsSync(v1.fullPath) && fs.statSync(v1.fullPath).size > 1000);
  assert.ok(fs.existsSync(v2.fullPath) && fs.statSync(v2.fullPath).size > 1000);
  assert.notEqual(fs.readFileSync(v1.fullPath).compare(fs.readFileSync(v2.fullPath)), 0, 'distinct voices produce distinct audio');
  assert.ok(v1.meta.duration > 0.3 && v2.meta.duration > 0.3);
  assert.ok(Array.isArray(v1.peaks) && v1.peaks.length > 0);
  console.log(`PASS 9/9 AI TTS synthesis verified (${v1.provider} / ${v2.provider}, ${v1.meta.duration.toFixed(1)}s & ${v2.meta.duration.toFixed(1)}s)`);

  // =========================================================================
  // 10. Multi-Sampler Parameter Matrix Override (#46)
  // =========================================================================
  const dualGraph = {
    prompt: {
      1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'demo.safetensors' } },
      2: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 5.0, sampler_name: 'euler', scheduler: 'normal', denoise: 1 } },
      3: { class_type: 'KSampler', inputs: { seed: 2, steps: 4, cfg: 5.0, sampler_name: 'euler', scheduler: 'normal', denoise: 0.4 } },
      4: { class_type: 'SaveImage', inputs: { images: ['3', 0] } },
    },
    meta: {},
  };
  applyControls(dualGraph, {
    modelPreset: 'custom:dual',
    experimentAxis: '步数 × CFG',
    steps: 40,
    cfg: 7.5,
    seed: 9999,
  });
  assert.equal(dualGraph.prompt[2].inputs.seed, 9999);
  assert.equal(dualGraph.prompt[3].inputs.seed, 9999, 'secondary sampler receives locked seed');
  assert.equal(dualGraph.prompt[2].inputs.cfg, 7.5);
  assert.equal(dualGraph.prompt[3].inputs.cfg, 7.5, 'secondary sampler receives matrix cfg');
  assert.equal(dualGraph.prompt[2].inputs.steps, 40);
  assert.equal(dualGraph.prompt[3].inputs.steps, 8, 'secondary refiner steps scaled proportionally (4 * 40/20 = 8)');
  assert.ok(dualGraph.meta.matrixTargets.length >= 6);
  console.log('PASS 10/12 multi-sampler parameter matrix (dual KSampler seed/cfg/proportional steps)');

  // =========================================================================
  // 11. HTTP Range Resumable Model Download (#53)
  // =========================================================================
  {
    const dlRoot = path.join(root, 'dl-models');
    fs.mkdirSync(path.join(dlRoot, 'diffusion_models'), { recursive: true });
    const prevModelsRoot = STUDIO_CONFIG.modelsRoot;
    const realFetch = globalThis.fetch;
    try {
      STUDIO_CONFIG.modelsRoot = dlRoot;
      const { downloadModelFile } = await import('../src/workflowDepsService.js');
      const hdr = Buffer.from(JSON.stringify({ w: { dtype: 'U8', shape: [64], data_offsets: [0, 64] } }));
      const lenBuf = Buffer.alloc(8);
      lenBuf.writeBigUInt64LE(BigInt(hdr.length));
      const fullModel = Buffer.concat([lenBuf, hdr, Buffer.alloc(64, 0x2a)]);
      // Pre-seed half-downloaded .qiyu.part file
      const partFile = path.join(dlRoot, 'diffusion_models', 'resumed.safetensors.qiyu.part');
      const splitAt = Math.floor(fullModel.length / 2);
      fs.writeFileSync(partFile, fullModel.subarray(0, splitAt));
      let seenRange = '';
      globalThis.fetch = async (_u, opts) => {
        seenRange = opts?.headers?.Range || '';
        const m = seenRange.match(/^bytes=(\d+)-$/);
        if (m) {
          const offset = Number(m[1]);
          return new Response(fullModel.subarray(offset), {
            status: 206,
            headers: { 'Content-Range': `bytes ${offset}-${fullModel.length - 1}/${fullModel.length}` },
          });
        }
        return new Response(fullModel, { status: 200 });
      };
      const dlRes = await downloadModelFile({ url: 'https://mock.models.invalid/resumed.safetensors', filename: 'resumed.safetensors' });
      assert.equal(seenRange, `bytes=${splitAt}-`);
      assert.equal(dlRes.resumedFromBytes, splitAt);
      assert.deepEqual(fs.readFileSync(dlRes.destPath), fullModel);
      assert.equal(fs.existsSync(partFile), false);
    } finally {
      globalThis.fetch = realFetch;
      STUDIO_CONFIG.modelsRoot = prevModelsRoot;
    }
  }
  console.log('PASS 11/12 HTTP Range 206 resumable model download & safetensors integrity');

  // =========================================================================
  // 12. Legacy Unlinked Shot Matching (#41) + Multi-Char Cross-Scene & Audio/Video Context (#43)
  // =========================================================================
  const pagesFixture = [
    {
      id: 'c1',
      name: '第一章',
      nodes: [
        {
          id: 'sc1',
          kind: 'script',
          title: '主剧本',
          scriptData: {
            story: '林夏与周墨在雨夜车站相遇，随后转场旧宅。',
            bible: {
              characters: [
                { name: '林夏', appearanceLock: '黑色风衣、短发、红色围巾' },
                { name: '周墨', appearanceLock: '' },
              ],
            },
            shots: [
              { id: 'sh1', shotNumber: 1, title: '雨夜车站', location: '车站', character: '林夏、周墨', visual: '林夏撑伞站在雨夜站台，周墨从列车走出', dialogueAudio: '林夏：你终于回来了。' },
              { id: 'sh2', shotNumber: 2, title: '旧宅重逢', location: '旧宅', character: '林夏、周墨', visual: '旧宅烛火摇曳，林夏和周墨面对面坐下', dialogueAudio: '周墨：东西带来了。' },
            ],
          },
        },
        { id: 'legacy-v2', kind: 'video', title: '镜2 旧宅测试', prompt: '旧宅烛火摇曳，面对面坐下', mediaUrl: '/media/v2.mp4', lastFrameUrl: '/media/v2_last.jpg' },
        { id: 'aud1', kind: 'audio', title: '旁白配音', prompt: '雨一直下个不停。', audioData: { name: '旁白', duration: 4.2 } },
      ],
    },
  ];
  const candidates = suggestShotBindings(pagesFixture[0].nodes[1], pagesFixture);
  assert.equal(candidates[0].shotId, 'sh2');
  assert.equal(candidates[0].recommended, true);
  const ctxSummary = buildProjectContextSummary(pagesFixture, [], [{ id: 'a1', projectId: 'p1', type: 'audio', name: '环境雨声', duration: 12 }], 'p1');
  assert.equal(ctxSummary.castMatrix.length, 2);
  const zhou = ctxSummary.castMatrix.find((x) => x.name === '周墨');
  assert.deepEqual(zhou.scenes.sort(), ['旧宅', '车站']);
  assert.ok(zhou.warnings.some((w) => w.includes('跨 2 个场景')));
  assert.ok(ctxSummary.audioLines.some((l) => l.includes('雨一直下个不停')));
  assert.ok(ctxSummary.audioLines.some((l) => l.includes('你终于回来了')));
  assert.deepEqual(ctxSummary.videoUrls, ['/media/v2.mp4']);
  console.log('PASS 12/12 legacy shot binding suggestion & cross-scene cast + audio/video context');

  console.log('ALL_12_V2_UPGRADE_CHECKS_PASSED');
} finally {
  if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('qy-upg-')) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
