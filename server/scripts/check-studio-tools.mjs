// Offline regression checks. No project data or real model service is used.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-test-'));
process.env.COMFY_MODELS_ROOT = dataDir;
const { AssetStore } = await import('../src/assetStore.js');
const { studioTools } = await import('../src/studioTools.js');
const { downloadModelFile } = await import('../src/workflowDepsService.js');
const realFetch = globalThis.fetch;
const model = 'example.safetensors';
const meta = Buffer.from(JSON.stringify({ sample: { dtype: 'U8', shape: [1], data_offsets: [0, 1] } }));
const size = Buffer.alloc(8);
size.writeBigUInt64LE(BigInt(meta.length));
const small = Buffer.concat([size, meta, Buffer.from([1])]);
let damaged = false;
globalThis.fetch = async (url) => {
  if (url === 'https://mock.invalid/chat/completions')
    return Response.json({ choices: [{ message: { content: '["test/first","test/second"]' } }] });
  if (url === 'https://huggingface.co/api/models/test/first')
    return Response.json({ siblings: [{ rfilename: 'other.safetensors' }] });
  if (url === 'https://huggingface.co/api/models/test/second')
    return Response.json({ sha: 'abcd', siblings: [{ rfilename: 'sub/' + model }] });
  if (url === 'https://huggingface.co/test/second/resolve/abcd/sub/' + model)
    return new Response(damaged ? small.subarray(0, -1) : small);
  throw Error('Unexpected remote request');
};
const start = async () => {
  const app = express();
  app.use(express.json());
  studioTools(
    app,
    Object.assign(Object.create(AssetStore.prototype), {
      dataDir,
      mediaDir: path.join(dataDir, 'media'),
      getLlmConfig: () => ({ enabled: true, baseUrl: 'https://mock.invalid', model: 'stub', apiKey: 'stub' }),
    }),
    {},
    { running: false },
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
};
let server = await start();
const request = async (p, body) => {
  const r = await realFetch(
    'http://127.0.0.1:' + server.address().port + p,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  );
  assert.ok(r.ok, p);
  return r;
};
try {
  const { url } = await (await request('/api/custom-workflows/ai-model', { filename: model })).json();
  assert.equal(url, 'https://huggingface.co/test/second/resolve/abcd/sub/' + model);
  const result = await downloadModelFile({ url, filename: model });
  assert.ok(result.destPath.startsWith(dataDir));
  assert.deepEqual(fs.readFileSync(result.destPath), small);
  damaged = true;
  await assert.rejects(downloadModelFile({ url, filename: model }), /长度不符/);
  assert.deepEqual(fs.readFileSync(result.destPath), small);
  fs.writeFileSync(path.join(dataDir, 'media', 'test.png'), 'fixture');
  const locations = { library: path.join(dataDir, 'library'), downloads: path.join(dataDir, 'downloads') };
  await request('/api/locations', locations);
  server.close();
  server = await start();
  assert.equal(await (await request('/media/test.png')).text(), 'fixture');
  for (let i = 0; i < 2; i++) await request('/api/local-download', { url: '/media/test.png' });
  assert.equal(fs.readFileSync(path.join(locations.downloads, 'test (1).png'), 'utf8'), 'fixture');
  console.log(
    'PASS: repository matching, model download, truncated file rejection, directory persistence and duplicate names',
  );
} finally {
  globalThis.fetch = realFetch;
  server.close();
  if (path.dirname(dataDir) === os.tmpdir() && path.basename(dataDir).startsWith('qiyu-test-'))
    fs.rmSync(dataDir, { recursive: true });
}
