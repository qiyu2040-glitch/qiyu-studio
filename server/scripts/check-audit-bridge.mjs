// Offline only: HTTP responses are synthetic, previews use test images and a one-second software-encoded clip.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import sharp from 'sharp';
import {videoFixture} from './testClip.mjs';
import {ComfyBridge} from '../src/comfyBridge.js';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'qiyu-bridge-'));
const tests=[];
const test=(name,run)=>tests.push({name,run});
const old='http://127.0.0.1:39637/old', next='http://127.0.0.1:39637/new';
const image=await sharp({create:{width:91,height:71,channels:3,background:'#334455'}}).png().toBuffer();
const orig=global.fetch;
const offline=()=>{throw Error('unexpected fixture request')};
const stable=async url=>Response.json(url.endsWith('/system_stats')?{system:{},devices:[{name:'virtual'}]}:{});
const latch=()=>{
  let ready;
  const wait=new Promise(r=>{ready=r});
  return {ready,wait};
};
function make(dirname,events=[]){
  const mediaDir=path.join(dirname,'media');
  fs.mkdirSync(mediaDir,{recursive:true});
  const b=new ComfyBridge({projectRoot:dirname,dataDir:dirname,mediaDir,broadcast:e=>events.push(e)});
  b.ensureWebSocket=()=>{};
  b.connected=true;
  b.baseUrl=old;
  b.mode='cloud';
  return b;
}
const graph={'1':{class_type:'SaveImage'}};
const files=(...names)=>Response.json({job:{status:{completed:true},outputs:{1:{images:names.map(filename=>({filename}))}}}});
const render=(b,opts={})=>b.queueAndWait(graph,{resumeId:'job',pollIntervalMs:2,...opts});
const started=b=>{assert.equal(b.engineBusy,true);assert.equal(b.promptListeners.size,1)};
const ended=b=>{assert.equal(b.engineBusy,false);assert.equal(b.promptListeners.size,0)};
const profile={url:old,mode:'cloud',authType:'header',authToken:'fixture',customHeaderName:'X-Test-Only'};

test('model discovery ignores delayed replies from a previous endpoint', async b=>{
  const start=latch(),hold=latch();
  const dirty=[];
  global.fetch=async (url,req)=>{
    const isOld=url.startsWith(old+'/');
    if(!isOld&&req.headers['X-Test-Only'])dirty.push(url);
    if(url.endsWith('/system_stats'))return stable(url);
    if(url.endsWith('/UNETLoader')){
      if(isOld){start.ready();await hold.wait}
      return Response.json({UNETLoader:{input:{required:{unet_name:[[isOld?'old':'new']]}}}});
    }
    return Response.json({});
  };
  const oldProfile=b.saveProfile(profile);
  const p=b.activateProfile(oldProfile.id);
  await start.wait;
  await b.probe(next);
  hold.ready();
  await p;
  assert.equal(b.baseUrl,next);
  assert.deepEqual(b.availableModels.unets,['new']);
  assert.equal(dirty.length,0);
});

test('stale quick check cannot disconnect a new endpoint', async b=>{
  const hold=latch();
  global.fetch=async url=>{
    if(url===old+'/system_stats'){await hold.wait;throw Error('old down')}
    return stable(url);
  };
  const p=b.isReachableQuick();
  await b.probe(next);
  hold.ready();
  await p;
  assert(b.connected&&b.baseUrl===next);
});

test('switch while checking nodes rejects mixed schemas', async b=>{
  const hold=latch();
  global.fetch=async url=>{
    if(url===old+'/object_info/SaveImage')await hold.wait;
    return stable(url);
  };
  const p=b.validateWorkflowFile(graph);
  await b.probe(next);
  hold.ready();
  await assert.rejects(p,/已切换/);
});

test('switch while reading a remote workflow cannot attach it to a new provider',async b=>{
  const hold=latch();
  global.fetch=async url=>{
    if(url.includes('/userdata/')){await hold.wait;return Response.json(graph)}
    return stable(url);
  };
  const p=b.fetchRemoteWorkflow('example.json');
  await b.probe(next);
  hold.ready();
  await assert.rejects(p,/已切换/);
});

test('read-only probe during a render cannot select a new destination or disconnect current one',async b=>{
  global.fetch=offline;
  const release=b.beginEngineUse();
  const state=await b.probe(next);
  assert.equal(state.baseUrl,old);
  assert.equal(state.connected,true);
  await assert.rejects(b.activateProfile('local-default'),/任务结束后/);
  release();release();ended(b);
});

test('save, status and broadcast never return authentication values',async (b,dir,events)=>{
  global.fetch=stable;
  const saved=b.saveProfile(profile);
  const connected=await b.activateProfile(saved.id);
  const state=b.getEndpointState();
  for(const value of [saved,connected,state,events]){
    assert(!JSON.stringify(value).includes('"authToken"'));
  }
  assert(state.profiles.find(p=>p.id===saved.id).hasAuth);
  assert.equal(typeof b.getRequestHeaders()['X-Test-Only'],'string');
  assert.deepEqual(b.getRequestHeaders({},next),{});
});

test('blank credential field reuses same-site auth in test and save, explicit clear works',async b=>{
  let headers;
  global.fetch=async (url,req)=>{headers=req.headers;return stable(url)};
  const p=b.saveProfile(profile);
  const form={...p,authToken:''};
  assert((await b.testProfile(form)).ok);
  assert(headers['X-Test-Only']);
  b.saveProfile(form);
  assert((await b.activateProfile(p.id)).connected);
  assert(b.getRequestHeaders()['X-Test-Only']);
  b.saveProfile({...form,authType:'none'});
  assert.deepEqual(b.getRequestHeaders(),{});
});

test('changing the URL, auth method or header requires new credentials',async b=>{
  const p=b.saveProfile(profile);
  let calls=0;
  global.fetch=async url=>{calls++;return stable(url)};
  for(const f of [{url:next},{authType:'bearer'},{customHeaderName:'another'}]){
    const form={...p,...f,authToken:''};
    await assert.rejects(b.testProfile(form),/重新填写/);
    assert.throws(()=>b.saveProfile(form),/重新填写/);
  }
  assert.equal(calls,0);
});

test('unreadable endpoint history is preserved on save',async (b,dir)=>{
  fs.writeFileSync(b.endpointsPath,'{broken');
  const s=make(dir);
  assert.throws(()=>s.saveProfile({url:old}),/保留原文件/);
  assert.equal(fs.readFileSync(b.endpointsPath,'utf8'),'{broken');
});

test('endpoint write failure rolls back create, activation, deletion and active state', async b=>{
  global.fetch=stable;
  const p=b.saveProfile({url:old});
  const snapshot=JSON.stringify(b.getEndpointState());
  const original=fs.renameSync;
  try {
    fs.renameSync=()=>{throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'})};
    assert.throws(()=>b.saveProfile({url:next}),/写入失败/);
    await assert.rejects(b.activateProfile(p.id),/写入失败/);
    await assert.rejects(b.deleteProfile(p.id),/写入失败/);
  } finally {fs.renameSync=original}
  assert(!fs.readdirSync(b.dataDir).some(f=>f.endsWith('.tmp')));
  assert.equal(JSON.stringify(b.getEndpointState()),snapshot);
});

test('interrupt belonging to another endpoint must not drop a local listener',async b=>{
  const listener={reject:()=>{throw Error('wrong endpoint')}};
  b.promptListeners.set('job',listener);
  assert.equal(await b.interrupt('job',next),false);
  assert.equal(b.promptListeners.get('job'),listener);
  b.promptListeners.clear();
});

test('switch after cancellation lookup never interrupts the new endpoint',async b=>{
  const urls=[];
  global.fetch=async url=>{
    urls.push(url);
    if(url.endsWith('/queue')&&urls.length===2)b.baseUrl=next;
    return Response.json({queue_running:[[0,'job']],queue_pending:[]});
  };
  assert.equal(await b.interrupt('job',old),false);
  assert(!urls.some(u=>u.endsWith('/interrupt')));
});

test('cancel before submission makes no HTTP calls',async b=>{
  let calls=0;
  global.fetch=async()=>{calls++;throw Error('called')};
  const ctrl=new AbortController();ctrl.abort();
  await assert.rejects(render(b,{resumeId:undefined,signal:ctrl.signal}),{name:'AbortError'});
  assert.equal(calls,0);
  ended(b);
});

test('late cancellation preserves the receipt when POST is accepted',async b=>{
  const ctrl=new AbortController();
  let received,posts=0;
  global.fetch=async url=>{
    if(url.endsWith('/prompt')){
      posts++;ctrl.abort();
      return Response.json({prompt_id:'job'});
    }
    return files();
  };
  await assert.rejects(render(b,{resumeId:undefined,signal:ctrl.signal,onPromptId:id=>{received=id}}),{name:'AbortError'});
  assert.deepEqual([received,posts],['job',1]);
  ended(b);
});

test('cancelling a live poll releases outstanding fetch, timer and preview',async b=>{
  const start=latch(),abort=new AbortController();
  let active;
  global.fetch=async (url,req)=>{active=req.signal;start.ready();await delay(35);return files()};
  const p=render(b,{signal:abort.signal});
  started(b);
  await start.wait;
  b.previewId='job';b.preview={id:'job',data:Buffer.alloc(1024)};
  abort.abort();
  await assert.rejects(p,{name:'AbortError'});
  assert(active.aborted);
  ended(b);assert(!b.preview);
});

test('WS completion waits for completed history, not a partial entry',async b=>{
  let checks=0;
  global.fetch=async url=>{
    if(url.includes('/history/'))return ++checks===1?Response.json({job:{status:{completed:false},outputs:{}}}):files('ok.png');
    return new Response(image);
  };
  const p=render(b);
  b.handleWsMessage({type:'executing',data:{prompt_id:'job',node:null}});
  assert.equal((await p).files.length,1);
  assert.equal(checks,2);
  ended(b);
});

test('truncated image batch leaves no published files and no staging debris',async b=>{
  global.fetch=async url=>{
    if(url.includes('/history/'))return files('ok.png','bad.png');
    return new Response(url.includes('bad.png')?image.subarray(0,130):image);
  };
  await assert.rejects(render(b),/校验/);
  assert.deepEqual(fs.readdirSync(b.mediaDir),[]);
  ended(b);
});

test('cancel during streamed video body leaves no staging file',async b=>{
  const ctrl=new AbortController();
  global.fetch=async url=>{
    if(url.includes('/history/'))return files('clip.mp4');
    return new Response(new ReadableStream({start(s){
      s.enqueue(videoFixture.subarray(0,40));
      setTimeout(()=>ctrl.abort(),6);
      setTimeout(()=>{try{s.enqueue(videoFixture.subarray(40));s.close()}catch{}},40);
    }}));
  };
  await assert.rejects(render(b,{signal:ctrl.signal}),{name:'AbortError'});
  assert.deepEqual(fs.readdirSync(b.mediaDir),[]);
  ended(b);
});

test('malformed media response cannot follow valid headers',async b=>{
  global.fetch=async url=>url.includes('/history/')?files('bad.mp4'):new Response(videoFixture.subarray(0,900));
  await assert.rejects(render(b),/校验/);
  assert.deepEqual(fs.readdirSync(b.mediaDir),[]);
  ended(b);
});

test('disk full on batch publication removes only new files',async b=>{
  const saved=path.join(b.mediaDir,'prior.png');
  fs.writeFileSync(saved,image);
  global.fetch=async url=>url.includes('/history/')?files('a.png','b.png'):new Response(image);
  const move=fs.promises.rename;
  let calls=0;
  try{
    fs.promises.rename=async(...args)=>{
      if(++calls===2)throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'});
      return move(...args);
    };
    await assert.rejects(render(b),/ENOSPC/);
  }finally{fs.promises.rename=move}
  assert.deepEqual(fs.readdirSync(b.mediaDir),['prior.png']);
  assert(fs.readFileSync(saved).equals(image));ended(b);
});

test('valid mixed batch preserves byte content, dimensions, metadata and ranking',async b=>{
  const big=await sharp(image).resize(220,160).webp().toBuffer();
  global.fetch=async url=>url.includes('/history/')?files('small.png','large.webp','video.mp4'):
    new Response(url.includes('small.png')?image:url.includes('large.webp')?big:videoFixture);
  const result=await render(b);
  assert.deepEqual(result.files.map(f=>f.width),[220,91,64]);
  assert(result.files[2].mediaMeta.duration>0);
  for(const [i,buffer] of [big,image,videoFixture].entries())assert(fs.readFileSync(result.files[i].fullPath).equals(buffer));
  ended(b);
});

test('100 sequential poll completions release every engine hold and listener',async b=>{
  let calls=0;
  global.fetch=async()=>{calls++;return files()};
  for(let i=0;i<100;i++){await render(b);ended(b)}
  assert.equal(calls,100);
});

let failures=0;
try {
  for(const {name,run} of tests){
    global.fetch=offline;
    const dir=fs.mkdtempSync(path.join(root,'case-'));
    const events=[];
    try {
      await run(make(dir,events),dir,events);
      console.log('PASS',name);
    } catch(e) {
      failures++;
      console.log('FAIL',name,e.name,e.message.split('\n')[0].slice(0,100));
    }
  }
} finally {
  global.fetch=orig;
  fs.rmSync(root,{force:true,recursive:true,maxRetries:4});
}
console.log('SUMMARY',JSON.stringify({total:tests.length,failed:failures}));
if(failures)process.exitCode=1;
