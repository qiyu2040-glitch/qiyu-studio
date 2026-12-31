import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import express from 'express';
import { AssetStore } from '../src/assetStore.js';
import { installDownloadRoutes } from '../src/downloads.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-files-'));
const store = new AssetStore(root);
const dir = path.join(root, '下载');
let configured = '';
let server;
let shown;
async function start() {
  const app = express();
  app.use(express.json());
  installDownloadRoutes(app, store, () => configured, (file, select) => { shown = {file,select}; }, dir);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return app.locals.downloads;
}
async function call(route, data, status = 200) {
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + route,
    data ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)} : {});
  const result = await response.json();
  assert.equal(response.status, status, result.error);
  return result;
}

try {
  const downloads = await start();
  fs.writeFileSync(path.join(store.mediaDir, '参考 1.png'), 'first');
  fs.writeFileSync(path.join(store.exportsDir, 'cut.mp4'), 'video');
  const body = {url:'/media/参考 1.png',name:'角色.png'};
  const group = await Promise.all(Array.from({length:5}, () => call('local-download',body)));
  assert.equal(new Set(group.map(e => e.dest)).size, 5);
  assert.equal(fs.readFileSync(path.join(dir, '角色 (4).png'),'utf8'),'first');
  const video = await call('local-download', {url:'/exports/cut.mp4'});
  assert.equal(video.size, 5);
  const json = await call('downloads/json',{name:'项目.json',content:'{"ok":true}'});
  assert.deepEqual(JSON.parse(fs.readFileSync(json.dest)),{ok:true});
  await call('downloads/json',{name:'invalid.bat',content:'{}'},400);
  await call('local-download',{url:'/media/../data.json'},400);
  await call('downloads/show',{id:'made-up',dest:json.dest},400);
  assert.equal(shown,undefined);
  await call('downloads/show',{legacy:{...body,time:Date.now()}});
  assert.equal(shown.file, path.join(dir,'角色.png'));
  await call('downloads/show',{legacy:{...body,name:'../数据',time:Date.now()}},400);
  configured = path.join(root,'新目录');
  fs.mkdirSync(configured);
  const packed = await downloads.save('项目.zip',video.dest);
  assert.equal(packed.dest,path.join(configured,'项目.zip'));
  await call('downloads/show',{folder:true});
  assert.deepEqual(shown,{file:configured,select:false});
  server.close();
  await start();
  const {entries} = await call('downloads');
  assert.equal(entries.length,8);
  await call('downloads/show',{id:video.id});
  assert.deepEqual(shown,{file:video.dest,select:true});
  fs.renameSync(video.dest,video.dest + '.moved');
  await call('downloads/show',{id:video.id},400);
  await call('downloads/remove',{ids:[video.id]});
  assert.equal((await call('downloads')).entries.length,7);
  await call('downloads/remove',{ids:entries.map(e=>e.id)});
  assert.equal((await call('downloads')).entries.length,0);
  assert.ok(fs.existsSync(packed.dest) && fs.existsSync(json.dest));
  console.log('PASS downloads: concurrent copies, exports, folder switching, legacy lookup, history reload, missing files and non-destructive removal');
} finally {
  server?.close();
  if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('qiyu-files-'))
    fs.rmSync(root,{recursive:true,force:true});
}
