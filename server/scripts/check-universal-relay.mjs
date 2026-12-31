import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { AssetStore } from '../src/assetStore.js';
import { executeMediaApiJob, fetchMediaApiModels, testMediaApiProvider } from '../src/mediaApiService.js';
import { videoFixture } from './testClip.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-universal-relay-'));
const store = new AssetStore(tmpDir);
const colors = ['red', 'green', 'blue', 'orange'];
const localUrls = [];
for (let i = 0; i < colors.length; i++) {
  const buf = await sharp({ create: { width: 32, height: 32, channels: 3, background: colors[i] } }).png().toBuffer();
  const fname = `u_ref_${i + 1}.png`;
  fs.writeFileSync(path.join(store.mediaDir, fname), buf);
  localUrls.push(`/media/${fname}`);
}
const samplePng = fs.readFileSync(path.join(store.mediaDir, 'u_ref_1.png'));

const origFetch = globalThis.fetch;
const origSetTimeout = globalThis.setTimeout;

try {
  globalThis.setTimeout = (fn, ms, ...rest) => origSetTimeout(fn, ms >= 3000 && ms <= 5000 ? 5 : ms, ...rest);

  // ---- Scenario 1: Arbitrary New-API relay (bare domain, NOT qutuai.xyz) + multi-ref sd2.5 & kling-v4.5 & 1080p-45s ----
  const newApiOrigin = 'https://relay-alpha.example';
  const seenNewApi = [];
  globalThis.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    seenNewApi.push(`${method} ${url}`);
    if (url === `${newApiOrigin}/api/pricing`) {
      return Response.json({
        success: true,
        data: [
          { model_name: 'qm-sd2.5-720p', description: '30图 10音频 0视频 不卡脸 4–30秒', enable_groups: ['视频/生图'] },
          { model_name: 'qm-kling-v4.5-480p', description: '6图 0音频 0视频 不卡脸 4–45秒', enable_groups: ['视频/生图'] },
          { model_name: 'qm-kling-4.5-1080p-45s', description: '2图 0音频 0视频 不卡脸 4-45秒', enable_groups: ['视频/生图'] },
          { model_name: 'gpt-image-2.5-sunburst', description: '高质量 4k原生', enable_groups: ['视频/生图'] },
        ],
      });
    }
    if (url === `${newApiOrigin}/v1/logical-models`) return new Response('not found', { status: 404 });
    if (url === `${newApiOrigin}/v1/models`) {
      return Response.json({
        data: [
          { id: 'qm-sd2.5-720p', supported_endpoint_types: ['openai'] },
          { id: 'qm-kling-v4.5-480p', supported_endpoint_types: ['openai'] },
          { id: 'qm-kling-4.5-1080p-45s', supported_endpoint_types: ['openai'] },
          { id: 'gpt-image-2.5-sunburst', supported_endpoint_types: ['openai'] },
        ],
      });
    }
    if (url === `${newApiOrigin}/v1/videos` && method === 'POST') {
      const req = new Request(url, opts);
      const fd = await req.formData();
      assert.equal(fd.get('model'), 'qm-sd2.5-720p');
      assert.equal(fd.get('seconds'), '25');
      assert.equal(fd.get('prompt'), '@图1 与 @图2 在 @图3 对决，镜头切 @图4');
      assert.equal(fd.getAll('input_reference').length, 4);
      return Response.json({ task_id: 'na_task_99' });
    }
    if (url === `${newApiOrigin}/v1/videos/na_task_99`) {
      return Response.json({ status: 'completed', video_url: 'https://cdn-upstream.example/final.mp4' });
    }
    if (url === 'https://cdn-upstream.example/final.mp4') {
      assert.equal(new Headers(opts.headers).has('authorization'), false);
      return new Response(videoFixture, { headers: { 'content-type': 'video/mp4' } });
    }
    throw new Error(`Unexpected New-API fetch: ${method} ${url}`);
  };

  const discoveredNewApi = await fetchMediaApiModels({
    protocol: 'openai_compat',
    baseUrl: newApiOrigin, // bare domain without /v1!
    apiKey: 'sk-any-newapi-key',
  });
  assert.equal(discoveredNewApi.relayStyle, 'newapi');
  assert.equal(discoveredNewApi.normalizedBaseUrl, `${newApiOrigin}/v1`);
  assert.deepEqual(discoveredNewApi.imageModels.map((m) => m.id), ['gpt-image-2.5-sunburst']);
  assert.deepEqual(
    discoveredNewApi.videoModels.map((m) => [m.id, m.maxReferences, m.minDurationSec, m.maxDurationSec]),
    [
      ['qm-sd2.5-720p', 30, 4, 30],
      ['qm-kling-v4.5-480p', 6, 4, 45],
      ['qm-kling-4.5-1080p-45s', 2, 4, 45],
    ]
  );

  const savedNewApi = store.upsertMediaApiProvider({
    id: 'prov-na',
    name: 'Any NewAPI',
    protocol: 'openai_compat',
    baseUrl: discoveredNewApi.normalizedBaseUrl,
    relayStyle: discoveredNewApi.relayStyle,
    apiKey: 'sk-any-newapi-key',
    imageModels: discoveredNewApi.imageModels,
    videoModels: discoveredNewApi.videoModels,
  });
  const naProv = store.getMediaApiConfig().providers.find((p) => p.id === 'prov-na');
  assert.equal(savedNewApi.provider.relayStyle, 'newapi');

  const naOut = await executeMediaApiJob({
    provider: naProv,
    modelId: 'qm-sd2.5-720p',
    spec: {
      kind: 'video',
      mode: 'ref2va',
      modelPreset: 'api:prov-na:qm-sd2.5-720p',
      prompt: '<Picture 1> 与 <Picture 2> 在 <Picture 3> 对决，镜头切 <Picture 4>',
      duration: 25,
      aspect: '16:9',
      refImageUrls: localUrls,
    },
    assetStore: store,
  });
  assert.equal(naOut.mediaType, 'video');
  console.log('PASS Scenario 1: Arbitrary New-API relay bare domain + 4-image multipart direct upload + upstream CDN download');

  // ---- Scenario 2: TokenGo / OpenAPI-3.1 relay (bare domain) + seedance-2-5 multi-ref video & wan2.7-image multi-ref image ----
  const tgOrigin = 'https://relay-beta.example';
  let tgVideoBody = null;
  let tgImageBody = null;
  globalThis.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    if (url === `${tgOrigin}/api/pricing`) return new Response('not found', { status: 404 });
    if (url === `${tgOrigin}/v1/logical-models`) {
      return Response.json({
        models: [
          {
            id: 'seedance-2-5',
            category: 'video',
            display_name_zh: 'Seedance 2.5',
            param_schema: {
              duration: { enum: ['4', '5', '10', '15', '30'] },
              resolution: { enum: ['480p', '720p', '1080p'] },
              images: { max_items: 30 },
            },
          },
          {
            id: 'wan2.7-image',
            category: 'image',
            display_name_zh: 'Wan 2.7 图像',
            param_schema: {
              images: { max_items: 9 },
            },
          },
        ],
      });
    }
    if (url === `${tgOrigin}/v1/models`) {
      return Response.json({
        data: [
          { id: 'seedance-2-5', category: 'video', capabilities: ['video'], billing_unit: 'per_request', health_score: 99 },
          { id: 'wan2.7-image', category: 'image', capabilities: ['image'], billing_unit: 'per_request', health_score: 99 },
        ],
      });
    }
    if (url === `${tgOrigin}/v1/videos/generations` && method === 'POST') {
      tgVideoBody = JSON.parse(opts.body);
      return Response.json({ task_id: 'tg_vid_77' });
    }
    if (url === `${tgOrigin}/v1/tasks/tg_vid_77`) {
      return Response.json({
        id: 'tg_vid_77',
        status: 'completed',
        result_url: `${tgOrigin}/cdn/out.mp4`,
      });
    }
    if (url === `${tgOrigin}/cdn/out.mp4`) {
      return new Response(videoFixture, { headers: { 'content-type': 'video/mp4' } });
    }
    if (url === `${tgOrigin}/v1/images/generations` && method === 'POST') {
      tgImageBody = JSON.parse(opts.body);
      return Response.json({ data: [{ b64_json: samplePng.toString('base64') }] });
    }
    throw new Error(`Unexpected TokenGo fetch: ${method} ${url}`);
  };

  const discoveredTg = await fetchMediaApiModels({
    protocol: 'openai_compat',
    baseUrl: tgOrigin,
    apiKey: 'sk-tokengo-key',
  });
  assert.equal(discoveredTg.relayStyle, 'tokengo');
  assert.equal(discoveredTg.videoModels[0].id, 'seedance-2-5');
  assert.equal(discoveredTg.videoModels[0].maxReferences, 30);
  assert.equal(discoveredTg.videoModels[0].minDurationSec, 4);
  assert.equal(discoveredTg.videoModels[0].maxDurationSec, 30);
  assert.equal(discoveredTg.imageModels[0].id, 'wan2.7-image');
  assert.equal(discoveredTg.imageModels[0].maxReferences, 9);

  // Wrong model ID is caught immediately with exact suggestion
  const wrongCheck = await testMediaApiProvider({
    protocol: 'openai_compat',
    baseUrl: tgOrigin,
    relayStyle: 'tokengo',
    apiKey: 'sk-tokengo-key',
    videoModels: [{ id: 'doubao-seedance-2-5-260628', label: 'Wrong ID' }],
  });
  assert.equal(wrongCheck.ok, false);
  assert.match(wrongCheck.error, /seedance-2-5/);

  store.upsertMediaApiProvider({
    id: 'prov-tg',
    name: 'Any TokenGo',
    protocol: 'openai_compat',
    baseUrl: discoveredTg.normalizedBaseUrl,
    relayStyle: discoveredTg.relayStyle,
    apiKey: 'sk-tokengo-key',
    imageModels: discoveredTg.imageModels,
    videoModels: discoveredTg.videoModels,
  });
  const tgProv = store.getMediaApiConfig().providers.find((p) => p.id === 'prov-tg');

  const tgVidOut = await executeMediaApiJob({
    provider: tgProv,
    modelId: 'seedance-2-5',
    spec: {
      kind: 'video',
      mode: 'ref2va',
      modelPreset: 'api:prov-tg:seedance-2-5',
      prompt: '<Picture 1> 追逐 <Picture 2>，穿过 <Picture 3>',
      duration: 12,
      resolution: '720P',
      aspect: '16:9',
      refImageUrls: localUrls.slice(0, 3),
    },
    assetStore: store,
  });
  assert.equal(tgVidOut.mediaType, 'video');
  assert.equal(tgVideoBody.images.length, 3);
  assert.equal(tgVideoBody.prompt, '@图片1 追逐 @图片2，穿过 @图片3');
  assert.equal(tgVideoBody.resolution, '720p');

  const tgImgOut = await executeMediaApiJob({
    provider: tgProv,
    modelId: 'wan2.7-image',
    spec: {
      kind: 'image',
      mode: 'edit',
      modelPreset: 'api:prov-tg:wan2.7-image',
      prompt: '融合三张参考图风格',
      aspect: '16:9',
      resolution: '1K',
      refImageUrls: localUrls.slice(0, 3),
    },
    assetStore: store,
  });
  assert.equal(tgImgOut.mediaType, 'image');
  assert.equal(tgImageBody.images.length, 3);
  console.log('PASS Scenario 2: TokenGo relay auto-discovery, wrong-ID suggestion, 3-image video & 3-image edit');

  // ---- Scenario 3: Unclassified third-party relay auto-falling back /videos (404) -> /videos/generations -> /tasks/{id} + metadata.video_url ----
  const customOrigin = 'https://relay-gamma.example/v1';
  globalThis.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    if (url === `${customOrigin}/videos` && method === 'POST') return new Response('no /videos', { status: 404 });
    if (url === `${customOrigin}/videos/generations` && method === 'POST') return Response.json({ id: 'gamma_42' });
    if (url === `${customOrigin}/videos/generations/gamma_42`) return new Response('poll at /tasks', { status: 404 });
    if (url === `${customOrigin}/tasks/gamma_42`) {
      return Response.json({ status: 'completed', metadata: { video_url: `${customOrigin}/dl/out.mp4` } });
    }
    if (url === `${customOrigin}/dl/out.mp4`) {
      return new Response(videoFixture, { headers: { 'content-type': 'video/mp4' } });
    }
    throw new Error(`Unexpected Gamma fetch: ${method} ${url}`);
  };
  const gammaOut = await executeMediaApiJob({
    provider: {
      id: 'prov-gamma',
      name: 'Gamma Relay',
      protocol: 'openai_compat',
      enabled: true,
      baseUrl: customOrigin,
      apiKey: 'sk-gamma',
      videoModels: [{ id: 'custom-vid-v1', label: 'Custom Vid' }],
    },
    modelId: 'custom-vid-v1',
    spec: { kind: 'video', mode: 't2v', prompt: 'sunrise over mountains', duration: 8, aspect: '16:9' },
    assetStore: store,
  });
  assert.equal(gammaOut.mediaType, 'video');
  console.log('PASS Scenario 3: Unclassified relay route fallback (/videos -> /videos/generations -> /tasks + metadata.video_url)');
} finally {
  globalThis.fetch = origFetch;
  globalThis.setTimeout = origSetTimeout;
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
