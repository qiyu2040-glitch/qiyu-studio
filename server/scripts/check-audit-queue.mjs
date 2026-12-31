// Isolated regression suite. All engine/provider traffic uses in-memory fixtures.
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import sharp from 'sharp';
import {videoFixture} from './testClip.mjs';
import {ComfyBridge} from '../src/comfyBridge.js';
import {QueueManager} from '../src/queueManager.js';
import {localStudio} from '../src/localStudio.js';
import {retryTransient} from '../src/queueV2.js';
import {executeMediaApiJob} from '../src/mediaApiService.js';
import {createProgressTracker} from '../src/renderProgress.js';
import {localVlm} from '../src/localVlmService.js';

const tmp = mkdtempSync(path.join(os.tmpdir(),'qiyu-audit-queue-'));
const originalFetch = global.fetch, originalTimer=global.setTimeout;
const png = await sharp({create:{width:128,height:96,channels:3,background:'steelblue'}}).png().toBuffer();
const origin = 'http://127.0.0.1:39631';
const provider = {id:'fixture',name:'fixture',protocol:'openai_compat',baseUrl:'https://offline.invalid/v1',enabled:true,apiKey:'offline'};
const imageSpec = {kind:'image',nodeId:'a',modelPreset:'api:fixture:example',prompt:'test'};
const localSpec = {kind:'image',nodeId:'a',modelPreset:'custom:offline',prompt:'test',autoFreeVram:false};
const graph = {'1':{class_type:'SaveImage',inputs:{}}};
function setup(options={}){
  const dataDir = mkdtempSync(path.join(tmp,'data-'));
  const mediaDir = path.join(dataDir,'media');
  mkdirSync(mediaDir);
  const records=[],events=[],broadcast=e=>events.push(e);
  const bridge = new ComfyBridge({projectRoot:dataDir,dataDir,mediaDir,broadcast});
  bridge.mode='cloud';
  bridge.baseUrl=origin;
  bridge.ensureWebSocket=()=>{};
  bridge.connected=true;
  const store = {dataDir,mediaDir,getMediaApiConfig:()=>({providers:[options.provider||provider],concurrency:3}),
    addAsset:a=>{records.push(a);return a},getCacheSettings:()=>({autoClearAfterVideo:false})};
  const queue = ()=>new QueueManager({comfyBridge:bridge,assetStore:store,customWorkflowStore:{
    buildPrompt:()=>({prompt:structuredClone(graph),meta:{engine:'fixture'}})},broadcast});
  const q = queue();
  const routes={};
  localStudio({get:(p,h)=>routes['GET '+p]=h,post:(p,h)=>routes['POST '+p]=h},q,bridge,{},store);
  const action = async body=>{
    const res={code:200,status(code){this.code=code;return this},json(data){this.data=data}};
    await routes['POST /api/local/queue']({body},res);
    return res;
  };
  return {dataDir,mediaDir,bridge,q,queue,store,events,records,action,routes};
}
const waitFor=async f=>{
  const deadline=Date.now()+4000;
  while (!f()) {
    if(Date.now()>deadline)throw Error('fixture did not settle');
    await delay(3);
  }
};
const fastPoll = ()=>{global.setTimeout=(cb,n,...a)=>originalTimer(cb,[2500,3000,3500,4000,5000].includes(n)?1:n,...a)};
const tests = [];
const test=(name,run)=>tests.push({name,run});
const offline=()=>{throw Error('unexpected network request')};
const validImage=()=>Response.json({data:[{b64_json:png.toString('base64')}]});

test('Gemini never resubmits a 4K request as default after HTTP 400',async()=>{
  const {store}=setup();
  const posts=[];
  global.fetch=async (url,opt)=>{posts.push(JSON.parse(opt.body));return Response.json({error:{message:'Invalid payload'}},{status:400})};
  await assert.rejects(executeMediaApiJob({assetStore:store,provider:{...provider,protocol:'gemini'},modelId:'image-test',spec:{...imageSpec,resolution:'4K'}}),/400/);
  assert.equal(posts.length,1);
  assert.equal(posts[0].generationConfig.imageConfig.imageSize,'4K');
});
test('Tela model rejection cannot fall through to a second paid route',async()=>{
  const {store}=setup();
  const calls=[];
  global.fetch=async url=>{calls.push(url); return Response.json({error:{message:'model not found'}},{status:404})};
  await assert.rejects(executeMediaApiJob({assetStore:store,provider:{...provider,protocol:'tela'},modelId:'example',
    spec:{...imageSpec,refImageUrls:['https://offline.invalid/fixture.png']}}),/404/);
  assert.equal(calls.length,1);
});
for(const protocol of ['kling','dashscope_wan'])test(protocol+' image receipt survives restart without a second POST',async()=>{
  fastPoll();
  const {q,queue,records}=setup({provider:{...provider,protocol}});
  let posts=0,reads=0;
  global.fetch=async (url,opt)=>{
    if(opt?.method==='POST'){
      posts++;
      return Response.json(protocol==='kling'?{data:{task_id:'once'}}:{output:{task_id:'once'}});
    }
    if(url.endsWith('/once')){
      if(++reads===1)throw Error('offline');
      const link='https://offline.invalid/out.png';
      return Response.json(protocol==='kling'?{data:{task_status:'succeed',task_result:{images:[{url:link}]}}}:{output:{task_status:'SUCCEEDED',results:[{url:link}]}});
    }
    if(url.endsWith('/out.png'))return new Response(png);
    return offline();
  };
  q.enqueue(imageSpec);
  await waitFor(()=>!q.running);
  assert.equal(q.jobs[0].status,'failed');
  assert.equal(q.list()[0].resumeOnly,true);
  const restored = queue();
  assert.equal(restored.jobs[0].qutuTask.id,'once');
  restored.jobs[0].status='queued';
  restored.pump();
  await waitFor(()=>!restored.running);
  assert.equal(restored.jobs[0].status,'completed',restored.jobs[0].message);
  assert.deepEqual([posts,reads,records.length],[1,2,1]);
});
test('uncertain payment stays protected across restart and requires explicit retry',async()=>{
  let posts=0;
  const {q,queue,action}=setup();
  global.fetch=async ()=>{posts++;throw Error('unconfirmed submission')};
  const job=q.enqueue(imageSpec);
  await waitFor(()=>!q.running);
  assert.equal(queue().list()[0].uncertainOrder,true);
  const denied=await action({action:'retry',id:job.id});
  assert.equal(denied.code,400);
  assert.equal(posts,1);
  global.fetch=async ()=>{posts++;return validImage()};
  assert.equal((await action({action:'retry',id:job.id,confirmNewOrder:true})).code,200);
  await waitFor(()=>!q.running);
  assert.equal(posts,2);
  assert.equal(q.jobs[0].status,'completed');
  assert(!q.list()[0].uncertainOrder);
});
test('external generation without measured progress stays indeterminate',async()=>{
  const {q,events}=setup();
  global.fetch=async ()=>validImage();
  q.enqueue(imageSpec);
  await waitFor(()=>!q.running);
  const states=events.flatMap(e=>e.jobs||[]).filter(j=>j.status==='running');
  assert(states.length>=2);
  assert(states.every(j=>j.indeterminate&&j.progress===0),JSON.stringify(states.map(j=>j.progress)));
  assert.equal(q.jobs[0].status,'completed');
  assert.equal(q.list()[0].indeterminate,false);
});
test('Tela reports 3% as 3%, never as a weighted 18%',async()=>{
  fastPoll();
  const values=[];
  const {store}=setup();
  let reads=0;
  global.fetch=async(url,opt)=>{
    if(opt.method==='POST')return Response.json({id:'fixture'});
    if(++reads===1)return Response.json({status:'running',progress:0.03});
    return Response.json({status:'failed'});
  };
  await assert.rejects(executeMediaApiJob({assetStore:store,provider:{...provider,protocol:'tela'},
    modelId:'model',spec:{kind:'video'},onProgress:(pct,msg)=>{if(msg.includes('3%'))values.push(pct)}}),/失败/);
  assert.deepEqual(values,[3]);
});
test('no media record on truncated API image, no .part leak',async()=>{
  const {q,records,mediaDir}=setup();
  global.fetch=async()=>Response.json({data:[{b64_json:png.subarray(0,150).toString('base64')}]});
  q.enqueue(imageSpec);
  await waitFor(()=>!q.running);
  assert.equal(q.jobs[0].status,'failed');
  assert.equal(records.length,0);
  assert.deepEqual(readdirSync(mediaDir),[]);
});
test('cancel by node rejects ambiguous canvases, exact job cancellation is isolated',async()=>{
  const {q}=setup();
  q.paused=true;
  const jobs=q.enqueueBatch(['one','two'].map(canvasId=>({...imageSpec,canvasId})));
  await assert.rejects(q.cancel({nodeId:'a'}),/任务编号|画布/);
  await q.cancel({jobId:jobs[0].id});
  assert.deepEqual(q.jobs.map(j=>j.status),['cancelled','queued']);
});
test('duplicate node identifiers cannot read a different job preview',async()=>{
  const {q,bridge,routes}=setup();
  q.activeJob={nodeId:'n',promptId:'p',id:'current'};
  bridge.preview={id:'p',data:Buffer.from([1]),type:'image/png'};
  const read=jobId=>{
    const res={code:200,set(){},type(){return this},status(n){this.code=n;return this},send(){},end(){}};
    routes['GET /api/local/preview/:node']({params:{node:'n'},query:{jobId}},res);
    return res.code;
  };
  assert.deepEqual([read('different'),read('current'),read(undefined)],[204,200,200]);
});
test('retry wait is released when its job is cancelled',async()=>{
  const {q,bridge}=setup();
  bridge.mode='local';
  q.paused=true;
  const j=q.enqueue(localSpec);
  q.retryLimit=2;
  assert(retryTransient(q,q.jobs[0],Error('ECONNRESET'),false));
  try{
    await q.cancel({jobId:j.id});
    assert(!q.waitingRetry);
  }finally{clearTimeout(q.waitingRetry)}
});
test('disk write failures cannot acknowledge pause/resume or queue reordering',async()=>{
  const {q,action}=setup();
  q.paused=true;
  const jobs=q.enqueueBatch([imageSpec,{...imageSpec,nodeId:'b'}]);
  mkdirSync(q.persistPath+'.tmp');
  const move=await action({action:'move',id:jobs[1].id});
  assert.equal(move.code,400);
  assert.equal(q.jobs[0].id,jobs[0].id);
  assert.equal((await action({action:'resume'})).code,400);
  assert.equal(q.paused,true);
  assert(q.jobs.every(j=>j.status==='queued'));
});
test('removed job cannot be retried by delayed engine lookup',async()=>{
  const {q,bridge,action}=setup();
  q.paused=true;
  const j=q.enqueue(localSpec);
  Object.assign(q.jobs[0],{status:'failed',promptId:'lost',endpoint:bridge.baseUrl});
  let unlock;
  bridge.locate=()=>new Promise(res=>{unlock=res});
  const retry=action({action:'retry',id:j.id});
  q.clearFinished();
  unlock('missing');
  assert.equal((await retry).code,400);
  assert.equal(q.jobs.length,0);
});
test('32 step sampler, unknown node, multi-pass reset and per-step ETA',async()=>{
  let now=1000;
  const tick=createProgressTracker({'7':{class_type:'KSampler'},'19':{class_type:'Other'}},()=>now);
  tick('executing',{node:'7'});
  now+=2000;
  const p=n=>tick('progress',{node:'7',value:n,max:32});
  const first=p(1);
  assert.equal(first.progress,3.125);
  assert.equal(first.live.firstMs,2000);
  now+=1100;p(2);
  now+=900;assert.equal(p(3).live.averageMs,1000);
  now+=300;assert.equal(p(1).live.averageMs,undefined);
  assert.equal(tick('executing',{node:'19'}).live.phase,'other');
});

function renderFixture(bridge,contents,files=Object.keys(contents)){
  bridge.probe=async()=>({connected:true});
  let submitted=0;
  global.fetch=async url=>{
    if(url.endsWith('/prompt')){submitted++;return Response.json({prompt_id:'work'})}
    if(url.endsWith('/history/work'))return Response.json({work:{status:{completed:true},outputs:{1:{images:files.map(filename=>({filename}))}}}});
    if(url.includes('/view?')){
      const data=contents[new URL(url).searchParams.get('filename')];
      return typeof data==='function'?data():new Response(data);
    }
    return offline();
  };
  return ()=>submitted;
}
test('Comfy cannot publish HTML as an image, batch cleanup is atomic',async()=>{
  const {bridge,mediaDir}=setup();
  const posts=renderFixture(bridge,{'first.png':png,'second.png':'<html>upstream error</html>'});
  await assert.rejects(bridge.queueAndWait(graph,{pollIntervalMs:2}),/损坏|校验|错误|无效|解码|格式/);
  assert.deepEqual(readdirSync(mediaDir),[]);
  assert.equal(posts(),1);
});
test('corrupted mp4 cannot be published after valid history',async()=>{
  const {bridge,mediaDir}=setup();
  renderFixture(bridge,{'bad.mp4':Buffer.alloc(1024)});
  await assert.rejects(bridge.queueAndWait(graph,{pollIntervalMs:2}),/损坏|校验|无效|错误|解码|格式/);
  assert.deepEqual(readdirSync(mediaDir),[]);
});
test('Comfy cancellation during download aborts transfer without a leftover file',async()=>{
  const {bridge,mediaDir}=setup();
  const ctrl=new AbortController();
  renderFixture(bridge,{'first.png':()=>{ctrl.abort();return new Response(png)}});
  await assert.rejects(bridge.queueAndWait(graph,{pollIntervalMs:2,signal:ctrl.signal}));
  assert.deepEqual(readdirSync(mediaDir),[]);
});
test('engine selection stays locked through submission and result download',async()=>{
  const {bridge}=setup();
  let pending,downloading;
  global.fetch=async url=>{
    if(url.endsWith('/prompt')){pending=bridge.engineBusy;return Response.json({prompt_id:'one'})}
    if(url.endsWith('/history/one'))return Response.json({one:{status:{completed:true},outputs:{1:{images:[{filename:'img.png'}]}}}});
    if(url.includes('/view?')){downloading=bridge.engineBusy;return new Response(png)}
    return offline();
  };
  const out=await bridge.queueAndWait(graph,{pollIntervalMs:2});
  assert.equal(out.files[0].width,128);
  assert.deepEqual([pending,downloading,bridge.engineBusy],[true,true,false]);
});
test('late probe cannot override a new engine or leak previous model results',async()=>{
  const {bridge}=setup();
  let release;
  const late=origin+'/old',current=origin+'/new';
  global.fetch=async url=>{
    if(url===late+'/system_stats')await new Promise(res=>{release=res});
    if(url.endsWith('/system_stats'))return Response.json({system:{},devices:[{name:url.includes('old')?'old':'new'}]});
    return Response.json({});
  };
  const older=bridge.probe(late);
  await bridge.probe(current);
  release();
  await older;
  assert.equal(bridge.baseUrl,current);
  assert.equal(bridge.remoteGpu.name,'new');
});
test('parallel identical health probes read each schema once',async()=>{
  const {bridge}=setup();
  const counts=new Map();
  global.fetch=async url=>{
    counts.set(url,(counts.get(url)||0)+1);
    return Response.json(url.endsWith('/system_stats')?{system:{}}:{});
  };
  await Promise.all(Array.from({length:8},()=>bridge.probe(origin)));
  const entries=[...counts.values()];
  console.log('METRIC concurrent probes',JSON.stringify({requests:entries.reduce((a,b)=>a+b,0),unique:counts.size}));
  assert(entries.every(v=>v===1));
});
test('cache cleanup cannot unload another cloud job',async()=>{
  const {q,store,bridge}=setup();
  let freed=0;
  store.getCacheSettings=()=>({autoClearAfterVideo:true,unloadModelsOnClear:true});
  bridge.probe=async()=>({connected:true});
  bridge.engineQueue=async()=>({running:['unrelated'],pending:[]});
  bridge.freeVram=async()=>{freed++;return true};
  bridge.queueAndWait=async ()=>({files:[{nodeId:'1',url:'/media/first.png',mediaType:'image',itemType:'output'}]});
  q.enqueue({...localSpec,autoFreeVram:true});
  await waitFor(()=>!q.running);
  assert.equal(q.jobs[0].status,'completed');
  assert.equal(freed,0);
});
test('same-model local batches reuse cache, groups commit assets once',async()=>{
  const {q,store,records,bridge}=setup();
  let freed=0,writes=0;
  store.getCacheSettings=()=>({autoClearAfterVideo:true,unloadModelsOnClear:true});
  store.addAssets=a=>{writes++;records.push(...a);return a};
  bridge.mode='local';
  // Omit engineQueue and getRequestHeaders here to avoid hardware and schema lookups.
  bridge.engineQueue=undefined;
  bridge.getRequestHeaders=undefined;
  bridge.probe=async()=>({connected:true});
  bridge.freeVram=async()=>{freed++;return true};
  bridge.queueAndWait=async ()=>({files:Array.from({length:8},(_,i)=>({nodeId:'1',url:'/media/out'+i+'.png',mediaType:'image',itemType:'output'}))});
  q.enqueueBatch(Array.from({length:4},(_,i)=>({...localSpec,nodeId:'n'+i,autoFreeVram:true})));
  await waitFor(()=>!q.running);
  assert(q.jobs.every(j=>j.status==='completed'),q.jobs[0].message);
  console.log('METRIC four consecutive 8-output jobs',JSON.stringify({writes:records.length===writes*8?writes:records.length,clears:freed,records:records.length}));
  assert.deepEqual([freed,writes,records.length],[1,4,32]);
});
test('single cancel during video metadata inspection never adds assets',async()=>{
  const {q,records,bridge,mediaDir}=setup();
  const file=path.join(mediaDir,'fixture.mp4');
  writeFileSync(file,videoFixture);
  bridge.probe=async()=>({connected:true});
  bridge.queueAndWait=async(g,{onPromptId})=>{
    onPromptId('mock-prompt');
    originalTimer(()=>q.cancel({jobId:q.jobs[0].id}),1);
    return {files:[{nodeId:'1',mediaType:'video',itemType:'output',fullPath:file,url:'/media/fixture.mp4'}]};
  };
  bridge.interrupt=async()=>true;
  q.enqueue({...localSpec,kind:'video'});
  await waitFor(()=>!q.running);
  assert.equal(q.jobs[0].status,'cancelled');
  assert.equal(records.length,0);
});
test('completed history and graphs are bounded while recipes remain available',async()=>{
  const {q,bridge}=setup();
  bridge.probe=async()=>({connected:true});
  bridge.queueAndWait=async()=>({files:[{nodeId:'1',mediaType:'image',itemType:'output',url:'/media/fixture.png'}]});
  q.enqueueBatch(Array.from({length:56},(_,i)=>({...localSpec,nodeId:'n'+i})));
  await waitFor(()=>!q.running);
  assert.equal(q.list().length,40);
  assert.equal(q.jobs.filter(j=>!!j.result?.compiledPrompt).length,0);
  assert.equal(q.jobs.length,40);
  assert.equal(readdirSync(path.join(q.assetStore.dataDir,'recipes')).length,56);
});
test('queued order cannot follow a changed channel across restart',async()=>{
  const original={...provider}, {q,queue}=setup({provider:original});
  let posts=0;
  global.fetch=async()=>{posts++;return validImage()};
  q.paused=true;
  q.enqueue(imageSpec);
  original.baseUrl='https://different.invalid/v1';
  const restored=queue();
  restored.paused=false;
  restored.resumeRecovered();
  await waitFor(()=>!restored.running);
  assert.equal(posts,0);
  assert.equal(restored.jobs[0].status,'failed');
  assert.match(restored.jobs[0].message,/渠道/);
});
test('direct response followed by disk failure stays protected on restart',async()=>{
  const {q,queue,store,action}=setup();
  let posts=0;
  global.fetch=async()=>{posts++;return validImage()};
  store.addAsset=()=>{throw Error('ENOSPC')};
  const j=q.enqueue(imageSpec);
  await waitFor(()=>!q.running);
  assert.equal(q.jobs[0].status,'failed');
  assert.equal(queue().list()[0].uncertainOrder,true);
  assert.equal((await action({action:'retry',id:j.id})).code,400);
  assert.equal(posts,1);
});
test('cancelled order without receipt requires explicit confirmation even after restart',async()=>{
  const {q,queue,action}=setup();
  let posted=false;
  global.fetch=async(url,opt)=>new Promise((resolve,reject)=>{
    posted=true;
    opt.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});
  });
  const j=q.enqueue(imageSpec);
  await waitFor(()=>posted);
  await q.cancel({jobId:j.id});
  await waitFor(()=>!q.running);
  const item=queue().list()[0];
  assert.equal(item.status,'cancelled');
  assert(item.uncertainOrder && item.retryable);
  assert.equal((await action({action:'retry',id:j.id})).code,400);
  global.fetch=async()=>validImage();
  assert.equal((await action({action:'retry',id:j.id,confirmNewOrder:true})).code,200);
  await waitFor(()=>!q.running);
  assert.equal(q.jobs[0].status,'completed');
});
test('unknown paid chain step blocks downstream submits while unrelated jobs succeed',async()=>{
  const {q}=setup();
  let posts=0;
  global.fetch=async()=>{
    if(!posts++)throw Error('lost response');
    return validImage();
  };
  q.enqueueChain([imageSpec,{...imageSpec,nodeId:'b'}]);
  q.enqueue({...imageSpec,nodeId:'c'});
  await waitFor(()=>!q.running);
  assert.deepEqual(q.jobs.map(j=>j.status),['failed','failed','completed']);
  assert.equal(posts,2);
  assert.deepEqual(q.list().map(j=>j.uncertainOrder),[true,false,false]);
});
test('VLM inference is not terminated by concurrent local rendering',async()=>{
  const {q,bridge}=setup();
  bridge.mode='local';
  bridge.engineQueue=undefined;
  bridge.getRequestHeaders=undefined;
  bridge.probe=async()=>({connected:true});
  bridge.queueAndWait=async()=>({files:[{nodeId:'1',url:'/media/ok.png',mediaType:'image',itemType:'output'}]});
  const original=localVlm.unload;
  let calls=0;
  localVlm.unload=async()=>{calls++};
  localVlm.pending.set('inference',{});
  try{
    q.enqueue(localSpec);
    await delay(30);
    assert.equal(calls,0);
    localVlm.pending.delete('inference');
    await waitFor(()=>!q.running);
    assert.equal(calls,1);
    assert.equal(q.jobs[0].status,'completed');
  }finally{localVlm.pending.delete('inference');localVlm.unload=original}
});
test('API progress preserves fractional percent and ignores malformed or unconfirmed completion',async()=>{
  fastPoll();
  const {store}=setup();
  let n=0;
  const pcts=[null,'99.5%','42frames','100%','999%'];
  const observed=[];
  global.fetch=async(url,opt)=>{
    if(opt.method==='POST')return Response.json({id:'v'});
    if(n>=pcts.length)return Response.json({status:'failed'});
    return Response.json({status:'running',progress:pcts[n++]});
  };
  await assert.rejects(executeMediaApiJob({provider,assetStore:store,modelId:'model',spec:{kind:'video'},
    onProgress:p=>{if(p!=null)observed.push(p)}}));
  assert.deepEqual(observed,[99.5]);
});
test('provider credentials are never attached to a cross-origin output URL',async()=>{
  const {store}=setup();
  const seen=[];
  global.fetch=async(url,opt)=>{
    if(opt.method==='POST')return Response.json({url:'https://test-cdn.invalid/out.png'});
    seen.push(new Headers(opt.headers).has('x-api-key')||new Headers(opt.headers).has('authorization'));
    return new Response(png);
  };
  await executeMediaApiJob({assetStore:store,provider:{...provider,protocol:'tela'},modelId:'image-test',spec:imageSpec});
  assert.deepEqual(seen,[false]);
});
test('same-origin authenticated media can redirect to a CDN without forwarding headers',async()=>{
  const {store}=setup();
  const seen=[];
  global.fetch=async(url,opt)=>{
    if(opt.method==='POST')return Response.json({url:provider.baseUrl+'/result'});
    seen.push(new Headers(opt.headers).has('x-api-key'));
    return String(url).endsWith('/result')?Response.redirect('https://test-cdn.invalid/out.png'):new Response(png);
  };
  await executeMediaApiJob({assetStore:store,provider:{...provider,protocol:'tela'},modelId:'image-test',spec:imageSpec});
  assert.deepEqual(seen,[true,false]);
});
test('duplicate reference slots keep their order but upload each file once per job',async()=>{
  const {store,bridge,q}=setup();
  const uploads=[];
  let bindings;
  store.resolveMediaPath=url=>url;
  bridge.probe=async()=>({connected:true});
  bridge.uploadFileToComfy=async path=>{uploads.push(path);return 'attachment-'+uploads.length};
  q.customWorkflowStore.buildPrompt=(preset,params)=>{
    bindings=params;return {prompt:structuredClone(graph),meta:{engine:'fixture'}};
  };
  bridge.queueAndWait=async()=>({files:[{nodeId:'1',url:'/media/ok.png',mediaType:'image',itemType:'output'}]});
  q.enqueue({...localSpec,firstFrameUrl:'/media/a.png',lastFrameUrl:'/media/b.png',
    refImageUrls:['/media/b.png','/media/a.png','/media/b.png']});
  await waitFor(()=>!q.running);
  assert.deepEqual(uploads,['/media/a.png','/media/b.png']);
  assert.deepEqual(bindings.refImageComfyNames,[bindings.lastFrameComfyName,bindings.firstFrameComfyName,bindings.lastFrameComfyName]);
});
test('cache cleanup is skipped if a matching job arrives during engine idle check',async()=>{
  const {q,store,bridge}=setup();
  let releases=0,resolve;
  bridge.probe=async()=>({connected:true});
  bridge.queueAndWait=async()=>({files:[{nodeId:'1',url:'/media/ok.png',mediaType:'image',itemType:'output'}]});
  store.getCacheSettings=()=>({autoClearAfterVideo:true,unloadModelsOnClear:true});
  bridge.engineQueue=()=>new Promise(r=>{resolve=r});
  bridge.freeVram=async()=>{releases++;return true};
  q.enqueue({...localSpec,autoFreeVram:true});
  await waitFor(()=>!!resolve||!q.running);
  q.enqueue({...localSpec,nodeId:'next'});
  resolve?.({running:[],pending:[]});
  await waitFor(()=>!q.running);
  assert.equal(releases,0);
});
test('legitimate tiny PNG is validated rather than rejected by byte count',async()=>{
  const {q,records}=setup();
  const tiny=await sharp({create:{width:1,height:1,channels:3,background:'white'}}).png().toBuffer();
  assert(tiny.length<128);
  global.fetch=async()=>Response.json({data:[{b64_json:tiny.toString('base64')}]});
  q.enqueue(imageSpec);
  await waitFor(()=>!q.running);
  assert.equal(records.length,1);
  assert.equal(q.jobs[0].result.mediaMeta.width,1);
});
let failures=0;
try{
  for(const {name,run} of tests){
    try{
      global.fetch=offline;
      await run();
      console.log('PASS '+name);
    }catch(e){
      failures++;
      console.error('FAIL '+name+' '+String(e.message).slice(0,200));
    }finally{
      global.fetch=offline;
      global.setTimeout=originalTimer;
    }
  }
  console.log('SUMMARY '+JSON.stringify({passed:tests.length-failures,failed:failures,total:tests.length}));
}finally{
  global.fetch=originalFetch;
  if(path.dirname(tmp)===path.resolve(os.tmpdir())&&path.basename(tmp).startsWith('qiyu-audit-queue-'))
    rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
if(failures) process.exitCode=1;
