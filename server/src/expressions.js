import { showInExplorer } from './explorer.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import Zip from 'adm-zip';
import { parse } from 'csv-parse/sync';
import sharp from 'sharp';
import multer from 'multer';
import express from 'express';

function readPack(buffer) {
  let entries;
  try {
    entries = new Zip(buffer).getEntries();
    if (entries.some((e) => e.entryName.includes('�'))) throw Error();
  } catch {
    const d = new TextDecoder('gbk');
    entries = new Zip(buffer, { decoder: { decode: (b) => d.decode(b), encode: Buffer.from } }).getEntries();
  }
  if (entries.length > 12000 || entries.reduce((t, e) => t + e.header.size, 0) > 512e6)
    throw Error('表情包过大');
  const files = new Map(entries.map((e) => [e.entryName.replace(/^\.\//, ''), e]));
  const csv = files.get('清单.csv');
  if (!csv) throw Error('缺少清单.csv');
  const groups = new Map();
  for (const [id, name, category, index, file, word] of parse(csv.getData(), {
    bom: true,
    from_line: 2,
    skip_empty_lines: true,
  })) {
    if (!id || !name || !category || !word || !/^\d+$/.test(index) || +index > 9999)
      throw Error('清单字段不完整');
    if (!groups.has(id)) groups.set(id, { id, name, category, items: [] });
    groups.get(id).items.push({ index: +index, word, file: files.get(file.replace(/^\.\//, '')) });
  }
  if (!groups.size) throw Error('清单为空');
  return [...groups.values()];
}

export function expressions(app, data, root, assets) {
  const dir = path.join(data, 'expressions'),
    db = path.join(dir, 'groups.json');
  fs.mkdirSync(dir, { recursive: true });
  let groups = fs.existsSync(db) ? JSON.parse(fs.readFileSync(db)) : [];
  const save = (next) => {
    fs.writeFileSync(db + '.tmp', JSON.stringify(next));
    fs.renameSync(db + '.tmp', db);
    groups = next;
  };
  const builtin = path.join(root, 'assets', 'Qiyu-Expr-Pack.zip');
  const imagePath = (file) => path.join(dir, file);
  async function merge(pack, repair = false) {
    const next = structuredClone(groups);
    let count = 0;
    for (const g of pack) {
      let target = next.find((t) => t.id === g.id);
      if (!target) {
        target = { ...g, items: [], custom: !repair };
        next.push(target);
      }
      const byIndex = new Map(target.items.map((i) => [i.index, i]));
      for (const { index, word, file } of g.items) {
        const prev = byIndex.get(index);
        if (repair && prev?.image && fs.existsSync(imagePath(prev.image))) continue;
        let image = prev?.image;
        if (file) {
          const bytes = file.getData();
          image = createHash('sha256').update(bytes).digest('hex') + '.png';
          if (!fs.existsSync(imagePath(image))) {
            const pic = sharp(bytes, { limitInputPixels: 25e6 });
            const meta = await pic.metadata();
            if (meta.width === 160 && meta.height === 160 && meta.format === 'png')
              fs.writeFileSync(imagePath(image), bytes);
            else await pic.resize(160, 160, { fit: 'cover' }).png().toFile(imagePath(image));
            count++;
          }
        }
        byIndex.set(index, { index, word: repair && prev ? prev.word : word, image });
      }
      target.items = [...byIndex.values()].sort((a, b) => a.index - b.index);
    }
    save(next);
    return count;
  }
  let pending = Promise.resolve();
  function route(fn) {
    return (req, res) => {
      pending = pending.then(() => fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));
    };
  }
  app.use('/api/expressions/images', express.static(dir, { index: false }));
  app.get(
    '/api/expressions',
    route(async (_, res) => {
      if (!groups.length && fs.existsSync(builtin)) await merge(readPack(builtin), true);
      res.json(groups);
    }),
  );
  app.post(
    '/api/expressions/repair',
    route(async (_, res) => {
      if (!fs.existsSync(builtin)) return res.status(409).json({error:'请先在系统设置 → 更新与修复下载表情包。'});
      res.json({ count: await merge(readPack(builtin), true) });
    }),
  );
  app.post(
    '/api/expressions/custom',
    route(({ body }, res) => {
      const words = String(body.words || '')
        .split('\n')
        .map((w) => w.trim())
        .filter(Boolean);
      if (!words.length || !body.name?.trim() || !body.category?.trim())
        throw Error('请填写类别、组名和词条');
      const next = structuredClone(groups);
      let g = next.find((t) => t.custom && t.name === body.name && t.category === body.category);
      if (!g) {
        g = { id: randomUUID(), name: body.name, category: body.category, custom: true, items: [] };
        next.push(g);
      }
      let i = Math.max(-1, ...g.items.map((t) => t.index));
      for (const word of words) g.items.push({ index: ++i, word });
      save(next);
      res.json({ count: words.length });
    }),
  );
  app.post(
    '/api/expressions/import',
    multer({ limits: { fileSize: 160e6 } }).single('pack'),
    route(async (req, res) => {
      const pack = readPack(req.file.buffer);
      const items = pack.flatMap((g) => g.items);
      if (req.query.apply !== '1')
        return res.json({
          groups: pack.length,
          names: pack.map((g) => g.name),
          total: items.length,
          images: items.filter((i) => i.file).length,
        });
      res.json({ count: await merge(pack) });
    }),
  );
  app.post('/api/expressions/open', route(async (_, res) => {
    if (process.platform === 'win32') await showInExplorer(assets.exportsDir, false);
    res.json({ path: assets.exportsDir });
  }));
  app.get(
    '/api/expressions/export',
    route(async (req, res) => {
      const zip = new Zip(),
        rows = ['组id,组名,类目,序号,文件名,词条'];
      const clean = (s) =>
        s
          .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
          .replace(/^\.+/, '_')
          .slice(0, 65);
      const folders = new Set();
      for (const g of groups.filter((g) => !req.query.id || g.id === req.query.id)) {
        let folder = clean(g.name);
        if (folders.has(clean(g.category) + '/' + folder)) folder += '_' + clean(g.id);
        folders.add(clean(g.category) + '/' + folder);
        for (const i of g.items) {
          const file = [
            clean(g.category),
            folder,
            String(i.index + 1).padStart(3, '0') + ' ' + clean(i.word) + '.png',
          ].join('/');
          if (i.image && fs.existsSync(imagePath(i.image)))
            zip.addFile(file, fs.readFileSync(imagePath(i.image)));
          rows.push(
            [g.id, g.name, g.category, i.index, file, i.word]
              .map((v) => '"' + String(v).replaceAll('"', '""') + '"')
              .join(','),
          );
        }
      }
      zip.addFile('清单.csv', Buffer.from('\ufeff' + rows.join('\r\n')));
      zip.addFile('说明.txt', Buffer.from('按组id和序号合并。可按清单路径添加自定义配图。'));
      const out = path.join(assets.exportsDir, 'Qiyu-Expr-Pack.zip');
      zip.writeZip(out);
      if (req.get('X-Qiyu-Download') === 'save') return res.json(await app.locals.downloads.save(path.basename(out), out));
      res.download(out);
    }),
  );
}
