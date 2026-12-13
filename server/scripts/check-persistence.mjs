import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AssetStore } from '../src/assetStore.js';
import { QueueManager } from '../src/queueManager.js';

// Uses a temporary store, no external engines or user projects.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-persistence-'));
try {
  const assets = new AssetStore(root);
  assets.saveProject({projectName:'测试工程',nodes:[]});
  const source = path.join(assets.mediaDir,'source.png');
  fs.writeFileSync(source,'fixture');
  const first = assets.addAsset({url:'/media/source.png',projectName:undefined});
  assert.equal(first.projectName,'测试工程');
  assets.importAssets(Array.from({length:210},(_,i)=>({url:'/media/'+i+'.png'})));
  assets.addAsset({url:'/media/last.png'});
  assert.equal(assets.listAssets('all').length,212);
  assets.deleteAsset(first.id);
  assert.equal(fs.readFileSync(source,'utf8'),'fixture');
  const queue = () => new QueueManager({comfyBridge:{mode:'cloud',probe:async()=>({connected:true})},assetStore:assets,broadcast:()=>{}});
  const q = queue();
  q.running=true;
  const jobs = q.enqueueChain(Array.from({length:55},(_,i)=>({nodeId:'n'+i,kind:'image'}))).jobs;
  assert.equal(q.list().length,55);
  const restored = queue();
  assert.equal(restored.jobs.filter(j=>j.status==='paused_recovery').length,55);
  assert.equal(restored.jobs[0].id,jobs[0].id);
  await restored.cancel({jobId:jobs[0].id});
  assert.equal(restored.clearFinished().removed,1);
  assert.equal(queue().jobs.length,54);
  restored.jobs = [];
  restored.running=true;
  restored.enqueueChain([{nodeId:'b',kind:'image',dependsOnNodeIds:['a']}]);
  restored.running=false;
  restored.chainOutputs.set('other:a',{url:'/media/old.png',kind:'image'});
  await restored.pump();
  assert.match(restored.jobs[0].error,/上游任务/);
  fs.writeFileSync(assets.dbPath,'invalid');
  assert.throws(()=>new AssetStore(root),/工程数据库/);
  assert.equal(fs.readFileSync(assets.dbPath,'utf8'),'invalid');
  console.log('PASS: project ownership, asset retention, 55-job recovery, cancellation, chain isolation, database protection');
} finally {
  if(path.dirname(root)===os.tmpdir() && path.basename(root).startsWith('qiyu-persistence-'))fs.rmSync(root,{recursive:true});
}
