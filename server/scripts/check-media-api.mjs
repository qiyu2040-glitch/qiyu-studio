/**
 * End-to-end verification for External Commercial Media APIs (all 6 protocols)
 * + Dual-Lane Multi-Concurrency QueueManager (parallel API pool while ComfyUI is offline,
 *   secret masking, mid-flight cancellation, and strict chain ordering under concurrency).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { AssetStore } from '../src/assetStore.js';
import { QueueManager } from '../src/queueManager.js';
import {
  executeMediaApiJob,
  signKlingJwt,
  isExternalApiPreset,
  parseExternalApiPreset,
  testMediaApiProvider,
  fetchMediaApiModels,
} from '../src/mediaApiService.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qy-media-api-'));
const assetStore = new AssetStore(tmpDir);

const pngBuf = await sharp({
  create: { width: 64, height: 64, channels: 3, background: { r: 42, g: 168, b: 245 } },
})
  .png()
  .toBuffer();
const pngB64 = pngBuf.toString('base64');
import {videoFixture as mp4Buf} from './testClip.mjs';
// Save a local reference image into mediaDir for i2i / i2v / flf2v tests
const refFile = path.join(assetStore.mediaDir, 'ref_seed.png');
fs.writeFileSync(refFile, pngBuf);

// Mock HTTP server simulating all 6 commercial API protocols + concurrency tracking
let inFlight = 0;
let peakInFlight = 0;
let telaInFlight = 0;
let telaPeakInFlight = 0;
let telaDeletedIds = [];
let telaFreeCount = 0;
const seenHeaders = {};
const seenBodies = {};
const taskPolls = new Map();

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const rawBody = Buffer.concat(chunks).toString('utf8');
  let body = null;
  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = rawBody;
  }
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const json = (obj, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };

  if (p === '/openai/keys/v1/models') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<!doctype html><html>Key management</html>');
  }
  if (p === '/openai/v1/models') return json({
    data: [{ id: 'happywan-720p' }, 'xo-happywan-480p', { id: 'gpt-image-2' }, { id: 'chat-model' }],
  });

  // Static download endpoints
  if (p === '/dl/image.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(pngBuf);
  }
  if (p === '/dl/video.mp4') {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    return res.end(mp4Buf);
  }

  // 1. OpenAI-compat Image (with configurable delay to prove true parallel execution)
  if (p === '/openai/v1/images/generations' && req.method === 'POST') {
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
    const delayMs = String(body?.prompt || '').includes('SLOW_CANCEL') ? 5000 : 320;
    const timer = setTimeout(() => {
      inFlight--;
      if (!res.writableEnded) json({ data: [{ b64_json: pngB64 }] });
    }, delayMs);
    req.on('close', () => {
      clearTimeout(timer);
      if (!res.writableEnded) inFlight = Math.max(0, inFlight - 1);
    });
    return;
  }
  // OpenAI-compat Video async + binary /content
  if (p === '/openai/v1/videos' && req.method === 'POST') {
    seenBodies.openaiVideo = body;
    return json({ id: 'vid_oai_1', status: 'queued' });
  }
  if (p === '/openai/v1/videos/vid_oai_1' && req.method === 'GET') {
    return json({ id: 'vid_oai_1', status: 'completed', progress: 100 });
  }
  if (p === '/openai/v1/videos/vid_oai_1/content' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    return res.end(mp4Buf);
  }

  // 2. Volcengine Ark (Seedream + Seedance)
  if (p === '/ark/api/v3/images/generations' && req.method === 'POST') {
    seenBodies.arkImage = body;
    return json({ data: [{ url: `${baseUrl}/dl/image.png` }] });
  }
  if (p === '/ark/api/v3/contents/generations/tasks' && req.method === 'POST') {
    seenBodies.arkVideo = body;
    return json({ id: 'ark_task_1' });
  }
  if (p === '/ark/api/v3/contents/generations/tasks/ark_task_1' && req.method === 'GET') {
    return json({ id: 'ark_task_1', status: 'succeeded', content: { video_url: `${baseUrl}/dl/video.mp4` } });
  }

  // 3. Kling (HS256 JWT + Image & I2V with image_tail)
  if (p === '/kling/v1/images/generations' && req.method === 'POST') {
    seenHeaders.klingAuth = req.headers.authorization;
    return json({ code: 0, data: { task_id: 'kling_img_1' } });
  }
  if (p === '/kling/v1/images/generations/kling_img_1' && req.method === 'GET') {
    return json({ code: 0, data: { task_status: 'succeed', task_result: { images: [{ url: `${baseUrl}/dl/image.png` }] } } });
  }
  if (p === '/kling/v1/videos/image2video' && req.method === 'POST') {
    seenBodies.klingI2v = body;
    return json({ code: 0, data: { task_id: 'kling_vid_1' } });
  }
  if (p === '/kling/v1/videos/image2video/kling_vid_1' && req.method === 'GET') {
    return json({ code: 0, data: { task_status: 'succeed', task_result: { videos: [{ url: `${baseUrl}/dl/video.mp4` }] } } });
  }

  // 4. DashScope Wan
  if (p === '/dash/api/v1/services/aigc/text2image/image-synthesis' && req.method === 'POST') {
    seenHeaders.dashAsync = req.headers['x-dashscope-async'];
    return json({ output: { task_id: 'dash_img_1' } });
  }
  if (p === '/dash/api/v1/tasks/dash_img_1' && req.method === 'GET') {
    return json({ output: { task_status: 'SUCCEEDED', results: [{ url: `${baseUrl}/dl/image.png` }] } });
  }

  // 5. MiniMax Hailuo
  if (p === '/mm/v1/video_generation' && req.method === 'POST') {
    seenBodies.mmVideo = body;
    return json({ task_id: 'mm_task_1', base_resp: { status_code: 0 } });
  }
  if (p === '/mm/v1/query/video_generation' && req.method === 'GET') {
    return json({ status: 'Success', file_id: 'mm_file_1', base_resp: { status_code: 0 } });
  }
  if (p === '/mm/v1/files/retrieve' && req.method === 'GET') {
    return json({ file: { download_url: `${baseUrl}/dl/video.mp4` } });
  }

  // 6. Google Gemini (Nano Banana generateContent + Veo predictLongRunning)
  if (p === '/gemini/v1beta/models/gemini-2.5-flash-image:generateContent' && req.method === 'POST') {
    seenHeaders.geminiKey = req.headers['x-goog-api-key'];
    seenBodies.geminiImg = body;
    return json({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngB64 } }] } }],
    });
  }
  if (p === '/gemini/v1beta/models/veo-3.0-generate-001:predictLongRunning' && req.method === 'POST') {
    seenBodies.geminiVeo = body;
    return json({ name: 'operations/veo_op_1' });
  }
  if (p === '/gemini/v1beta/operations/veo_op_1' && req.method === 'GET') {
    const n = (taskPolls.get('veo') || 0) + 1;
    taskPolls.set('veo', n);
    return json({
      name: 'operations/veo_op_1',
      done: true,
      response: { generateVideoResponse: { generatedSamples: [{ video: { uri: `${baseUrl}/dl/video.mp4` } }] } },
    });
  }

  // 7. Tela (sfumato-ai/tela serve: keyless local /v1/models, /v1/images/edits, /v1/videos, DELETE, /free)
  if (p === '/tela/v1/models' && req.method === 'GET') {
    return json({ data: [{ id: 'minimax_h3_ref2va_int8' }, { id: 'minimax_h3_image_int4' }] });
  }
  if ((p === '/tela/v1/images/generations' || p === '/tela/v1/images/edits') && req.method === 'POST') {
    telaInFlight++;
    telaPeakInFlight = Math.max(telaPeakInFlight, telaInFlight);
    seenBodies.telaImage = body;
    seenHeaders.telaAuth = req.headers.authorization || '';
    setTimeout(() => {
      telaInFlight--;
      if (!res.writableEnded) json({ data: [{ b64_json: pngB64 }] });
    }, 180);
    return;
  }
  if (p === '/tela/v1/videos' && req.method === 'POST') {
    seenBodies.telaVideo = body;
    return json({ id: 'tela_vid_1', status: 'queued' });
  }
  if (p === '/tela/v1/videos/tela_vid_1' && req.method === 'GET') {
    return json({ id: 'tela_vid_1', status: 'completed', progress: 100 });
  }
  if (p === '/tela/v1/videos/tela_vid_1/content' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    return res.end(mp4Buf);
  }
  if (p === '/tela/v1/videos/tela_vid_1' && req.method === 'DELETE') {
    telaDeletedIds.push('tela_vid_1');
    return json({ deleted: true });
  }
  if (p === '/tela/free' && req.method === 'POST') {
    telaFreeCount++;
    return json({ ok: true });
  }

  res.writeHead(404);
  res.end('Not found: ' + p);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

try {
  // ---- Test 1: Preset parsing & secret masking ----
  assert.equal(isExternalApiPreset('api:prov-1:gpt-image-1'), true);
  assert.equal(isExternalApiPreset('moss-sft-int8'), false);
  assert.deepEqual(parseExternalApiPreset('api:prov-1:model:v2'), { providerId: 'prov-1', modelId: 'model:v2' });

  const { provider: pubOai } = assetStore.upsertMediaApiProvider({
    id: 'prov-oai',
    name: 'Mock OpenAI',
    protocol: 'openai_compat',
    enabled: true,
    baseUrl: `${base}/openai/v1`,
    apiKey: 'sk-secret-1234567890',
    imageModels: [{ id: 'gpt-image-1', label: 'GPT Image' }],
    videoModels: [{ id: 'sora-2', label: 'Sora 2' }],
  });
  assert.equal(pubOai.apiKey, '');
  assert.equal(pubOai.hasApiKey, true);
  assert.match(pubOai.apiKeyPreview, /^sk-s••••7890$/);
  // Updating name without apiKey preserves stored secret
  assetStore.upsertMediaApiProvider({ id: 'prov-oai', name: 'Mock OpenAI Renamed' });
  assert.equal(assetStore.getMediaApiConfig().providers[0].apiKey, 'sk-secret-1234567890');
  console.log('PASS 1/5 secret masking & preset parsing');

  const relay = assetStore.getMediaApiConfig().providers[0];
  const list = await fetchMediaApiModels(relay);
  assert.deepEqual(list.videoModels.map(m => m.id), ['happywan-720p', 'xo-happywan-480p']);
  assert.equal(list.videoModels[0].maxDurationSec,45);
  const limits = assetStore.upsertMediaApiProvider({ id:'prov-oai',videoModels:[...list.videoModels, {id:'custom-video',maxDurationSec:23}] });
  assert.equal(limits.provider.videoModels[2].maxDurationSec,23);
  assert.deepEqual(list.imageModels.map(m => m.id), ['gpt-image-2']);
  assert.deepEqual(list.otherModels.map(m => m.id), ['chat-model']);
  assert.match((await testMediaApiProvider(relay)).message, /HappyWan/);
  const dashboard = { ...relay, baseUrl: base + '/openai/keys/v1' };
  assert.equal((await testMediaApiProvider(dashboard)).ok, false);
  await assert.rejects(fetchMediaApiModels(dashboard), /网页/);
  console.log('PASS HappyWan detection & HTML dashboard rejection');

  // ---- Test 2: Kling HS256 JWT signing & all 6 protocols ----
  const jwt = signKlingJwt('ak-test', 'sk-test-secret');
  const [h, pl, sig] = jwt.split('.');
  const expectedSig = crypto
    .createHmac('sha256', 'sk-test-secret')
    .update(`${h}.${pl}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  assert.equal(sig, expectedSig);

  const runProto = async (provider, modelId, spec) =>
    executeMediaApiJob({ provider, modelId, spec, assetStore });

  const oaiVid = await runProto(
    { name: 'OAI', protocol: 'openai_compat', enabled: true, baseUrl: `${base}/openai/v1`, apiKey: 'sk-1' },
    'sora-2',
    { kind: 'video', prompt: 'ocean wave', aspect: '16:9', duration: 5 }
  );
  assert.equal(oaiVid.mediaType, 'video');
  assert.ok(fs.existsSync(oaiVid.fullPath));

  const arkImg = await runProto(
    { name: 'Ark', protocol: 'volcengine_ark', enabled: true, baseUrl: `${base}/ark/api/v3`, apiKey: 'ark-key' },
    'doubao-seedream-4-0-250828',
    { kind: 'image', prompt: 'cyberpunk street', aspect: '16:9', resolution: '1K' }
  );
  assert.equal(arkImg.width, 64);

  const arkVid = await runProto(
    { name: 'Ark', protocol: 'volcengine_ark', enabled: true, baseUrl: `${base}/ark/api/v3`, apiKey: 'ark-key' },
    'doubao-seedance-1-0-pro-250528',
    { kind: 'video', prompt: 'zoom in', aspect: '16:9', duration: 5, firstFrameUrl: '/media/ref_seed.png', lastFrameUrl: '/media/ref_seed.png' }
  );
  assert.equal(arkVid.mediaType, 'video');
  assert.equal(seenBodies.arkVideo.content.length, 3);

  const klingProv = { name: 'Kling', protocol: 'kling', enabled: true, baseUrl: `${base}/kling`, apiKey: 'ak-1', secretKey: 'sk-1' };
  const klingImg = await runProto(klingProv, 'kling-v2', { kind: 'image', prompt: 'portrait', aspect: '3:4' });
  assert.equal(klingImg.width, 64);
  assert.match(seenHeaders.klingAuth, /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const klingVid = await runProto(klingProv, 'kling-v2-master', {
    kind: 'video', prompt: 'walk forward', firstFrameUrl: '/media/ref_seed.png', lastFrameUrl: '/media/ref_seed.png', duration: 5,
  });
  assert.equal(klingVid.mediaType, 'video');
  assert.ok(seenBodies.klingI2v.image && seenBodies.klingI2v.image_tail);

  const dashImg = await runProto(
    { name: 'Wan', protocol: 'dashscope_wan', enabled: true, baseUrl: `${base}/dash`, apiKey: 'dash-key' },
    'wanx2.1-t2i-turbo',
    { kind: 'image', prompt: 'ink mountain', aspect: '16:9' }
  );
  assert.equal(dashImg.width, 64);
  assert.equal(seenHeaders.dashAsync, 'enable');

  const mmVid = await runProto(
    { name: 'MiniMax', protocol: 'minimax_hailuo', enabled: true, baseUrl: `${base}/mm`, apiKey: 'mm-key' },
    'MiniMax-Hailuo-02',
    { kind: 'video', prompt: 'city night', duration: 6 }
  );
  assert.equal(mmVid.mediaType, 'video');

  const gemProv = { name: 'Gemini', protocol: 'gemini', enabled: true, baseUrl: `${base}/gemini/v1beta`, apiKey: 'AIzaTest' };
  const gemImg = await runProto(gemProv, 'gemini-2.5-flash-image', {
    kind: 'image', prompt: 'cinematic bridge', aspect: '16:9', refImageUrls: ['/media/ref_seed.png'],
  });
  assert.equal(gemImg.width, 64);
  assert.equal(seenHeaders.geminiKey, 'AIzaTest');
  assert.equal(seenBodies.geminiImg.contents[0].parts.length, 2);

  const gemVid = await runProto(gemProv, 'veo-3.0-generate-001', {
    kind: 'video', prompt: 'drone orbit', aspect: '16:9', duration: 5, firstFrameUrl: '/media/ref_seed.png',
  });
  assert.equal(gemVid.mediaType, 'video');
  assert.ok(seenBodies.geminiVeo.instances[0].image?.bytesBase64Encoded);

  // 7. Native Tela protocol (keyless probe + model fetch + image edit + video with RelayVSR + DELETE cleanup)
  const telaProv = { id: 'prov-tela', name: 'Local Tela', protocol: 'tela', enabled: true, baseUrl: `${base}/tela/v1`, apiKey: '' };
  const telaProbe = await testMediaApiProvider(telaProv);
  assert.equal(telaProbe.ok, true);
  assert.match(telaProbe.message, /minimax_h3_ref2va_int8/);
  const telaModels = await fetchMediaApiModels(telaProv);
  assert.equal(telaModels.ok, true);
  assert.ok(telaModels.videoModels.some((m) => m.id === 'minimax_h3_ref2va_int8'));
  assert.ok(telaModels.imageModels.some((m) => m.id === 'minimax_h3_image_int4'));

  const telaImg = await runProto(telaProv, 'tela-h3-image', {
    kind: 'image', prompt: 'cinematic portrait', aspect: '16:9', resolution: '1K', refImageUrls: ['/media/ref_seed.png'], seed: 42, steps: 8,
  });
  assert.equal(telaImg.width, 64);
  assert.equal(seenHeaders.telaAuth, '');
  assert.equal(seenBodies.telaImage.refs.length, 1);

  const telaVid = await runProto(telaProv, 'tela-h3-relayvsr', {
    kind: 'video', prompt: 'camera push in', aspect: '16:9', resolution: '544P', duration: 5, firstFrameUrl: '/media/ref_seed.png', lastFrameUrl: '/media/ref_seed.png', seed: 100, steps: 8,
  });
  assert.equal(telaVid.mediaType, 'video');
  assert.equal(seenBodies.telaVideo.frames, 124);
  assert.equal(seenBodies.telaVideo.upscaler, 'relayvsr:x2');
  assert.ok(seenBodies.telaVideo.first_frame && seenBodies.telaVideo.last_frame);
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(telaDeletedIds.includes('tela_vid_1'), 'Tela DELETE /v1/videos/{id} cleanup must be called');
  console.log('PASS 2/6 all 7 external protocols verified (OpenAI/Ark/Kling JWT/DashScope/MiniMax/Gemini+Veo/Tela)');

  // ---- Test 3: True Multi-Concurrency (3 parallel API jobs while ComfyUI is OFFLINE!) ----
  assetStore.setMediaApiConcurrency(3);
  const offlineBridge = {
    mode: 'local',
    baseUrl: 'http://127.0.0.1:19999',
    probe: async () => ({ connected: false }),
    interrupt: async () => false,
  };
  const queue = new QueueManager({
    comfyBridge: offlineBridge,
    assetStore,
    skillManager: null,
    customWorkflowStore: null,
    broadcast: () => {},
  });

  inFlight = 0;
  peakInFlight = 0;
  const t0 = Date.now();
  const submitted = [];
  for (let i = 0; i < 5; i++) {
    submitted.push(
      queue.enqueue({
        nodeId: `node-${i}`,
        kind: 'image',
        title: `并发任务 ${i + 1}`,
        modelPreset: 'api:prov-oai:gpt-image-1',
        prompt: `parallel prompt ${i}`,
        aspect: '1:1',
        resolution: '1K',
      })
    );
  }
  // Wait for all 5 to complete
  while (queue.jobs.some((j) => j.status === 'queued' || j.status === 'running')) {
    await new Promise((r) => setTimeout(r, 40));
  }
  const elapsedMs = Date.now() - t0;
  assert.equal(peakInFlight, 3, `Expected peakInFlight=3, got ${peakInFlight}`);
  assert.ok(elapsedMs < 1600, `Expected parallel completion <1600ms, got ${elapsedMs}ms`);
  assert.ok(submitted.every((s) => queue.jobs.find((j) => j.id === s.id)?.status === 'completed'));
  console.log(`PASS 3/5 true multi-concurrency verified (peakInFlight=${peakInFlight}, 5×320ms jobs finished in ${elapsedMs}ms with ComfyUI offline)`);

  // ---- Test 4: Mid-flight API Cancellation ----
  const slowJob = queue.enqueue({
    nodeId: 'node-cancel',
    kind: 'image',
    title: '可取消慢任务',
    modelPreset: 'api:prov-oai:gpt-image-1',
    prompt: 'SLOW_CANCEL test',
  });
  const fastJob = queue.enqueue({
    nodeId: 'node-keep',
    kind: 'image',
    title: '并行保留任务',
    modelPreset: 'api:prov-oai:gpt-image-1',
    prompt: 'fast keep test',
  });
  await new Promise((r) => setTimeout(r, 80));
  await queue.cancel({ jobId: slowJob.id });
  while (queue.jobs.some((j) => j.status === 'queued' || j.status === 'running')) {
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.equal(queue.jobs.find((j) => j.id === slowJob.id)?.status, 'cancelled');
  assert.equal(queue.jobs.find((j) => j.id === fastJob.id)?.status, 'completed');
  console.log('PASS 4/5 mid-flight API cancellation isolates cleanly from sibling concurrent jobs');

  // ---- Test 5: Chain Ordering Respected Even Under Concurrency=4 ----
  assetStore.setMediaApiConcurrency(4);
  const chainRes = queue.enqueueChain([
    {
      nodeId: 'chain-1',
      kind: 'image',
      title: '链路1-商业图',
      modelPreset: 'api:prov-oai:gpt-image-1',
      prompt: 'chain step 1',
    },
    {
      nodeId: 'chain-2',
      kind: 'image',
      title: '链路2-商业图接力',
      modelPreset: 'api:prov-oai:gpt-image-1',
      prompt: 'chain step 2',
      dependsOnNodeIds: ['chain-1'],
    },
  ]);
  while (queue.jobs.some((j) => j.status === 'queued' || j.status === 'running')) {
    await new Promise((r) => setTimeout(r, 40));
  }
  const j1 = queue.jobs.find((j) => j.id === chainRes.jobs[0].id);
  const j2 = queue.jobs.find((j) => j.id === chainRes.jobs[1].id);
  assert.equal(j1.status, 'completed');
  assert.equal(j2.status, 'completed');
  assert.ok(Date.parse(j2.startedAt) >= Date.parse(j1.finishedAt) - 5, 'Step 2 must start after Step 1 finishes');
  assert.equal(j2.result.sourceMediaUrl, j1.result.url);
  console.log('PASS 5/6 chain dependency ordering preserved under concurrent API pool');

  // ---- Test 6: Local 127.0.0.1 Tela runs strictly serial on Local GPU Lane 1 & auto-calls POST /free ----
  assetStore.upsertMediaApiProvider({
    id: 'prov-tela-local',
    name: 'Local Tela H3',
    protocol: 'tela',
    enabled: true,
    baseUrl: `${base}/tela/v1`,
    apiKey: '',
    imageModels: [{ id: 'tela-h3-image', label: 'Tela Image' }],
    videoModels: [{ id: 'tela-h3-ref2va', label: 'Tela Ref2VA' }],
  });
  telaInFlight = 0;
  telaPeakInFlight = 0;
  telaFreeCount = 0;
  assetStore.setMediaApiConcurrency(4);
  for (let i = 0; i < 3; i++) {
    queue.enqueue({
      nodeId: `tela-node-${i}`,
      kind: 'image',
      title: `本地 Tela 任务 ${i + 1}`,
      modelPreset: 'api:prov-tela-local:tela-h3-image',
      prompt: `local tela serial test ${i}`,
    });
  }
  while (queue.jobs.some((j) => j.status === 'queued' || j.status === 'running')) {
    await new Promise((r) => setTimeout(r, 40));
  }
  // Job status changes before the GPU lane finishes awaiting POST /free.
  const releaseDeadline = Date.now() + 9000;
  while (queue.comfyRunning && Date.now() < releaseDeadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(queue.comfyRunning, false, 'Local GPU lane did not finish cleanup');
  assert.equal(telaPeakInFlight, 1, `Local 127.0.0.1 Tela must run strictly serial (got peak=${telaPeakInFlight})`);
  assert.ok(telaFreeCount >= 1, `Expected POST /free to be called after local Tela batch (got ${telaFreeCount})`);
  console.log(`PASS 6/6 local 127.0.0.1 Tela enforced GPU serial lock (peak=${telaPeakInFlight}) & auto-called POST /free (${telaFreeCount}x)`);
  console.log('ALL_MEDIA_API_AND_CONCURRENCY_CHECKS_PASSED');
} finally {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
