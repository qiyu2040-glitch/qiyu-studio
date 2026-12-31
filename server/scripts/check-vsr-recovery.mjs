// No engine or model needed. Exercise the production bridge and queue with synthetic responses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {STUDIO_CONFIG} from '../src/config.js';
import {videoFixture} from './testClip.mjs';
import {ComfyBridge} from '../src/comfyBridge.js';
import {QueueManager} from '../src/queueManager.js';
import {buildKandinskyVideoSRPrompt} from '../src/workflowBuilder.js';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vsr-recovery-'));
const mediaDir=path.join(dir,'media');
fs.mkdirSync(mediaDir);
const original=global.fetch;
const events=[];
const b=new ComfyBridge({dataDir:dir,mediaDir,broadcast:e=>events.push(e)});
b.connected=true;
b.baseUrl='http://127.0.0.1:18189';
b.ensureWebSocket=()=>{};
const graph=buildKandinskyVideoSRPrompt({sourceComfyName:'offline.mp4'});
const resume=()=>b.queueAndWait(graph.prompt,{resumeId:'sim',pollIntervalMs:3,segment:true});
const complete=(outputs={})=>Response.json({sim:{status:{completed:true},outputs}});
const guard=setTimeout(()=>{throw Error('Test timed out')},15000);
try{
  let queues=0;
  global.fetch=async url=>{
    if(url.endsWith('/queue')){
      queues++;
      return Response.json(queues===1?{}:{queue_running:[],queue_pending:[]});
    }
    throw Error('timeout');
  };
  await assert.rejects(resume(),/未找到该任务/);
  assert.equal(queues,7);
  assert.equal(b.promptListeners.size,0);
  console.log('PASS incomplete queue ignored, missing task detected despite history errors');

  let histories=0,views=0,submissions=0;
  global.fetch=async url=>{
    if(url.endsWith('/prompt')){submissions++;return Response.json({prompt_id:'sim'})}
    if(url.includes('/history/') && ++histories===1)return complete({'4':{videos:[{filename:'part.mp4'}]}});
    if(url.includes('/view?') && ++views===2)return new Response(videoFixture);
    throw Error('timeout');
  };
  const {files}=await b.queueAndWait(graph.prompt,{pollIntervalMs:3,segment:true});
  assert.deepEqual([histories,views,submissions,files.length],[1,2,1,1]);
  console.log('PASS one submission, cached history and download retry');

  histories=0;
  global.fetch=async()=>++histories===1?Response.json({}):complete();
  const ws=resume();
  b.handleWsMessage({type:'executing',data:{prompt_id:'sim',node:null}});
  await ws;
  assert.equal(histories,2);
  console.log('PASS WS completion before history publication');

  b.activeChild={exitCode:null,killed:false};
  histories=0;
  global.fetch=async url=>{
    if(url.includes('/history/') && ++histories===15)return complete();
    throw Error('timeout');
  };
  await resume();
  b.activeChild=null;
  assert.equal(histories,15);
  assert.equal(b.connected,true);
  console.log('PASS managed engine survives 14 missed polling rounds');

  const input=path.join(mediaDir,'input.mp4');
  execFileSync(STUDIO_CONFIG.ffmpegPath,['-v','error','-f','lavfi','-i','color=s=1708x960:r=24','-frames:v','18','-c:v','libx264','-preset','ultrafast',input],{windowsHide:true});
  b.uploadFileToComfy=async()=>'offline.mp4';
  const q=new QueueManager({comfyBridge:b,assetStore:{dataDir:dir,mediaDir},broadcast:e=>events.push(e)});
  q.comfyRunning=true;
  const job={id:'test',nodeId:'video',kind:'video',spec:{mode:'upscale_kandinsky',upscaleScale:2},status:'running',progress:12,startedAt:new Date().toISOString()};
  q.jobs.push(job);
  const sent=[];
  let submitted;
  global.fetch=async(url,req)=>{
    if(url.endsWith('/prompt')){
      submitted=JSON.parse(req.body).prompt;
      return Response.json({prompt_id:'sim'});
    }
    if(req?.method==='POST'){sent.push(JSON.parse(req.body));return Response.json({})}
    if(url.endsWith('/queue'))return Response.json({queue_running:[[0,'sim']],queue_pending:[[1,'other']]});
    throw Error('timeout');
  };
  events.length=0;
  const result=q.runVideoWindows(job,job.spec,graph,input);
  const done=assert.rejects(result,/停止/);
  while(!b.promptListeners.has('sim'))await wait(10);
  assert.equal(submitted['3'].inputs.stitch,'pixels');
  await assert.rejects(b.activateProfile('unrelated'),/任务结束后/);
  b.handleWsMessage({type:'progress',data:{prompt_id:'sim',node:'3',value:45,max:90}});
  assert.match(job.message,/第 1 段.*45\/90/);
  assert.equal(job.progress,30.5);
  assert(!events.some(e=>e.type==='comfy_progress'));
  const response=await q.cancel({jobId:job.id});
  assert(response.stopping);
  assert.equal(job.status,'running');
  assert.deepEqual(sent,[{delete:['sim']},{prompt_id:'sim'}]);
  b.handleWsMessage({type:'execution_interrupted',data:{prompt_id:'sim'}});
  await done;
  assert.equal(job.status,'cancelled');
  assert.equal(q.upscaleRuns.size+b.promptListeners.size,0);
  assert(!fs.readdirSync(dir).some(name=>name.startsWith('vsr-')));
  assert.equal(b.engineBusy,false);
  console.log('PASS high-resolution tiled decode, weighted progress, scoped cancellation and cleanup');

  // Cancellation before a submission response must not pretend that a lost response stopped the GPU.
  let rejectPost;
  global.fetch=async()=>new Promise((resolve,reject)=>{rejectPost=reject});
  const early={...job,id:'early',status:'running',progress:12};
  q.jobs.push(early);
  const lost=assert.rejects(q.runVideoWindows(early,job.spec,graph,input),err=>err.unconfirmed===true);
  while(!rejectPost)await wait(10);
  assert((await q.cancel({jobId:early.id})).stopping);
  rejectPost(new TypeError('fetch failed'));
  await lost;
  assert.notEqual(early.status,'cancelled');
  assert(!b.engineBusy);
  console.log('PASS lost submission response never confirms cancellation');

  q.assetStore.getCacheSettings=()=>({autoClearAfterVideo:true,unloadModelsOnClear:true});
  early.status='failed';
  const cleared=[];
  b.freeVram=async opts=>cleared.push(opts);
  b.engineQueue=async()=>({running:['other'],pending:[]});
  await q.clearStoppedVideoCache(job,b.baseUrl,'sim');
  b.engineQueue=async()=>({running:[],pending:['other']});
  await q.clearStoppedVideoCache(job,b.baseUrl,'sim');
  b.engineQueue=async()=>({running:[],pending:[]});
  job.spec.autoFreeVram=false;
  await q.clearStoppedVideoCache(job,b.baseUrl,'sim');
  assert.equal(cleared.length,0);
  job.spec.autoFreeVram=true;
  await q.clearStoppedVideoCache(job,b.baseUrl,'sim');
  assert.deepEqual(cleared,[{unloadModels:true,freeMemory:true}]);
  console.log('PASS cache settings honored, no cleanup while other prompts are active');
}finally{
  clearTimeout(guard);
  global.fetch=original;
  fs.rmSync(dir,{recursive:true,force:true});
}
