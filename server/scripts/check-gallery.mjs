import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import express from 'express';
import sharp from 'sharp';
import { gallery } from '../src/gallery.js';
import { AssetStore } from '../src/assetStore.js';
import { STUDIO_CONFIG } from '../src/config.js';
const local = path.join(STUDIO_CONFIG.projectRoot, 'server/data/gallery');
const dir = fs.existsSync(path.join(local,'index.json')) ? local : path.join(STUDIO_CONFIG.projectRoot,'assets/gallery');
if (!fs.existsSync(path.join(dir, 'index.json'))) {
  console.log('SKIP: no gallery pack installed');
  process.exit(0);
}
delete process.env.SAMPLE_VIDEO_DIR;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qy-gallery-'));
const a = new AssetStore(tmp);
const app = express();
app.use(express.json());
gallery(
  app,
  {
    dataDir: dir === local ? path.dirname(dir) : tmp,
    mediaDir: a.mediaDir,
    db: a.db,
    currentProjectId: () => a.currentProjectId(),
    addAsset: (item) => a.addAsset(item),
  },
  STUDIO_CONFIG,
);
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
try {
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (body, route = '') => {
    const r = await fetch(base + '/api/v2/gallery' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const out = await r.json();
    assert.ok(r.ok, out.error);
    return out;
  };
  const catalog = await post({ sensitive: true });
  assert.equal(catalog.total, catalog.summary.records);
  assert.ok(catalog.items.length <= 36);
  const { entries } = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
  const all = entries.flatMap((x) => x.views.flatMap((v) => [v.image, v.thumb]));
  const queue = [...new Set(all)];
  let checked = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const file = queue.pop();
        const f = path.join(dir, file.slice(0, 2), file);
        const m = await sharp(f).metadata();
        assert.ok(m.width > 0 && m.height > 0);
        checked++;
      }
    }),
  );
  console.log(
    'Gallery indexed',
    catalog.total,
    catalog.counts,
    'links',
    all.length,
    'distinct images with readable dimensions',
    checked,
  );
  for (const [bucket, count] of Object.entries(catalog.counts)) {
    const found = await post({ bucket, sensitive: true, page: Math.ceil(count / 36) });
    assert.equal(found.items.length, ((count - 1) % 36) + 1);
    const row = found.items[0];
    const f = await post({ filter: '收藏', sensitive: true, fav: [row.id] });
    assert.equal(f.items[0].id, row.id);
    assert.equal((await post({ search: row.title.slice(0, 8), sensitive: true })).total > 0, true);
    if (!row.views.length) continue;
    for (const v of row.views) {
      const b = { projectId: a.currentProjectId(), id: row.id, image: v.image };
      const r = await post(b, '/use');
      const second = await post(b, '/use');
      assert.equal(r.asset.id, second.asset.id);
      assert.ok(fs.existsSync(a.resolveMediaPath(r.asset.url)));
    }
  }
  console.log('PASS pagination, filtering, favorites, reference copies and deduplication');
} finally {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
