// Offline contract tests. Requests cannot leave this process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import os from 'node:os';
import {crc32} from 'node:zlib';
import path from 'node:path';
import sharp from 'sharp';
import { AssetStore } from '../src/assetStore.js';
import { QueueManager } from '../src/queueManager.js';
import { resolveChainInputs } from '../src/chainInputs.js';
import { executeMediaApiJob, normalizedVideoSpec } from '../src/mediaApiService.js';
import { qutuBody, planQutu, isQutuVideo, temporaryImages } from '../src/qutuVideo.js';

const modelId='xo-happywan-720p', endpoint='https://api.qutu.ltd/v1/videos';
const provider={id:'demo',protocol:'openai_compat',baseUrl:'https://api.qutu.ltd/v1',enabled:true,apiKey:'fixture',videoModels:[{id:modelId}]};
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'qiyu-video-'));
const store=new AssetStore(dataDir);
const [a,b,v,sound]=['private-A.png','private-B.png','move.mp4','sound.wav'].map(n=>'/media/'+n);
const spec={qutuImageHost:'tmp0.cc',kind:'video',modelPreset:'api:demo:'+modelId,mode:'i2v',aspect:'16:9',duration:30,resolution:'544P',prompt:'<Picture 2> 走向 <Picture 1>',firstFrameUrl:a,lastFrameUrl:b,refImageUrls:[a,b]};
const args={provider,modelId,spec,assetStore:store};
const originalFetch=global.fetch, originalTimer=global.setTimeout;
import {videoFixture as clip} from './testClip.mjs';
const files=new Map();
try {
  const modelsUrl='https://api.qutu.ltd/v1/models';
  global.fetch=async url=>{
    assert.equal(url,modelsUrl);
    return Response.json({data:[{id:modelId}]});
  };
  global.setTimeout=(fn,ms,...rest)=>originalTimer(fn,ms===5000?1:ms,...rest);
  for(const url of [a,b,v,sound]){
    let bytes=url===v?clip:url===sound?Buffer.from('RIFF'):await sharp({create:{width:4,height:4,channels:3,background:url===a?'red':'blue'}}).png().toBuffer();
    if(url===a||url===b){
      const chunk=Buffer.alloc(23654+12);
      chunk.writeUInt32BE(23654);
      chunk.write('caBX',4);
      chunk.writeUInt32BE(0xe14499db,chunk.length-4);
      bytes=Buffer.concat([bytes.subarray(0,33),chunk,bytes.subarray(33)]);
    }
    files.set(url,bytes);
    fs.writeFileSync(store.resolveMediaPath(url),bytes);
  }
  // Two JUMBF APP11 segments, matching a multi-image reference job.
  const jpegUrl='/media/private-C.jpeg';
  const plain=await sharp({create:{width:512,height:512,channels:3,background:'green'}}).jpeg().toBuffer();
  const app11=(length,index)=>{
    const data=Buffer.alloc(length+2);
    data.writeUInt16BE(0xffeb);
    data.writeUInt16BE(length,2);
    data.write('JP',4);
    data.writeUInt16BE(1,6);
    data.writeUInt32BE(index,8);
    return data;
  };
  const jpeg=Buffer.concat([plain.subarray(0,2),app11(65018,1),app11(24008,2),plain.subarray(2)]);
  files.set(jpegUrl,jpeg);
  fs.writeFileSync(store.resolveMediaPath(jpegUrl),jpeg);
  let jpegResponse=plain;
  const before=fs.readdirSync(store.mediaDir);
  assert(isQutuVideo(provider,modelId));
  assert(!isQutuVideo({...provider,baseUrl:'https://api.qutu.ltd.example/v1'},modelId));
  assert(!isQutuVideo({...provider,protocol:'tela'},modelId));
  assert(!isQutuVideo(provider,'other-video'));
  assert.equal(normalizedVideoSpec(spec,null).duration,15);
  assert.equal(normalizedVideoSpec({...spec,duration:60},provider).duration,45);
  assert.throws(()=>normalizedVideoSpec({...spec,duration:3},provider),/最短/);
  assert.throws(()=>planQutu({...spec,prompt:'@图3'},modelId),/没有对应/);
  assert.throws(()=>planQutu({...spec,refImageUrls:Array(51).fill(a)},modelId),/最多/);
  assert.throws(()=>planQutu({refAudioUrls:[sound]},modelId),/请先添加/);
  assert.equal(planQutu({...spec,refImageUrls:[a,'https://example.com/2.png'],lastFrameUrl:undefined},modelId).entries.length,2);
  await assert.rejects(executeMediaApiJob({...args,spec:{...spec,qutuImageHost:undefined}}),/确认/);
  assert.deepEqual(planQutu({...spec,mode:'flf2v',prompt:'转场'},modelId).entries.map(x=>x[0]),['first_frame_image','last_frame_image']);
  assert.equal(JSON.parse(await qutuBody({prompt:'test',refImageUrls:['https://example.com/p.png']},modelId,store,new Headers())).prompt,'test\n参考画面：@图1');
  await assert.rejects(executeMediaApiJob({...args,spec:{...spec,firstFrameUrl:null,lastFrameUrl:null,refImageUrls:['/media/missing.png',b]}}),/不存在/);
  const chain={...spec,chainInputs:[{kind:'video',url:v,lastFrameUrl:a},{kind:'image',url:b},{kind:'video',url:v}],refAudioUrls:[sound]};
  resolveChainInputs(chain,()=>{},true);
  assert.deepEqual(chain.refVideoUrls,[v]);
  assert.throws(()=>planQutu(chain,modelId),/本地参考只支持图片/);
  const urls=['https://example.com/a.png','https://example.com/b.png'];
  const both=JSON.parse(await qutuBody({...spec,refImageUrls:urls,firstFrameUrl:null,lastFrameUrl:null,refVideoUrls:['https://example.com/test.mp4'],refAudioUrls:['https://example.com/test.wav']},modelId,store,new Headers()));
  assert.deepEqual(both.referenceImages,urls);
  assert.equal(both.referenceVideos.length,1);
  assert.equal(both.referenceAudios.length,1);
  let posts=0,polls=0,task,submitted,rejectJob=false,failSecond=false;
  const pictures=new Map(),live=new Set();
  let invalidReceipt=false, invalidPreview=false, cancelledReads=0;
  global.fetch=async(url,opts)=>{
    if(url===modelsUrl)return Response.json({data:[{id:modelId}]});
    if(url.startsWith('https://tmp0.cc/api/')){
      assert(!new Headers(opts.headers).has('authorization'));
      if(opts.method==='POST'){
        if(failSecond&&live.size===1)return new Response('',{status:429});
        const file=opts.body.get('file');
        assert.equal(file.name,file.type==='image/jpeg'?'ref.jpeg':'ref.png');
        assert.equal(opts.body.get('expires'),'1h');
        const id=String(pictures.size+1).padStart(12,'0');
        pictures.set(id,Buffer.from(await file.arrayBuffer()));
        live.add(id);
        const sha256=invalidReceipt?'0'.repeat(64):createHash('sha256').update(pictures.get(id)).digest('hex');
        return Response.json({success:true,fileId:id,deleteToken:'test',sha256,fileInfo:{expires:'1h'}});
      }
      const id=new URL(url).pathname.split('/')[3];
      assert(live.has(id));
      if(opts.method==='DELETE'){
        assert.equal(new URL(url).searchParams.get('token'),'test');
        live.delete(id);
        return Response.json({success:true});
      }
      const original=pictures.get(id);
      if(original[0]===0xff){
        assert.deepEqual(original,jpeg);
        assert.equal(opts.headers.Range,undefined);
        return new Response(jpegResponse,{headers:{'content-type':'image/jpeg'}});
      }
      assert.equal(original.toString('ascii',37,41),'caBX');
      const bytes=Buffer.concat([original.subarray(0,33),original.subarray(45+original.readUInt32BE(33))]);
      const end=Math.min(512,bytes.length)-1;
      if(!invalidPreview)assert.equal(opts.headers.Range,'bytes=0-'+end);
      if(invalidPreview){
        const wrong=Buffer.from(bytes);
        wrong[wrong.indexOf('IDAT')+6]^=1;
        return new Response(wrong,{headers:{'content-type':'image/png'}});
      }
      if(live.size===2)return new Response(bytes.subarray(0,end+1),{status:206,headers:{
        'content-type':'image/png','content-range':'bytes 0-'+end+'/'+bytes.length
      }});
      // Simulate a CDN ignoring Range, with a slow chunked response that never reaches EOF.
      const stream=new ReadableStream({
        start(c){c.enqueue(bytes.subarray(0,31));c.enqueue(bytes.subarray(31,end+1))},
        cancel(){cancelledReads++}
      });
      return new Response(stream,{headers:{'content-type':'image/png','transfer-encoding':'chunked'}});
    }
    if(url==='https://api.qutuai.xyz/mock.mp4'){
      assert.equal(opts.redirect,'manual');
      assert.equal(new Headers(opts.headers).has('authorization'),false);
      return new Response(clip);
    }
    assert.equal(opts.headers.get('authorization'),'Bearer fixture');
    if(url===endpoint){
      posts++;
      assert.equal(opts.method,'POST');
      assert.equal(opts.headers.get('content-type'),'application/json');
      submitted=JSON.parse(opts.body);
      assert.equal(live.size,2);
      if(rejectJob)return Response.json({error:{message:'invalid reference'}},{status:400});
      return Response.json({task_id:'remote-1'});
    }
    assert.equal(opts.method??'GET','GET');
    if(url===endpoint+'/remote-1'){
      if(!polls++)return new Response('',{status:429});
      return Response.json({status:'completed'});
    }
    assert.equal(url,endpoint+'/remote-1/content');
    return Response.redirect('https://api.qutuai.xyz/mock.mp4',307);
  };
  const output=await executeMediaApiJob({...args,onRemoteTask:id=>{task=id}});
  assert.equal(task,'remote-1');
  assert.equal(polls,2);
  assert.equal(cancelledReads,1);
  assert.equal(output.mediaType,'video');
  assert.equal(live.size,0);
  assert.deepEqual(Object.keys(submitted).sort(),['duration','model','prompt','ratio','referenceImages','resolution']);
  assert.equal(submitted.duration,30);
  assert.equal(submitted.ratio,'16:9');
  assert.equal(submitted.resolution,'720p');
  assert.equal(submitted.prompt,'@图2 走向 @图1');
  for(const [i,url] of submitted.referenceImages.entries()){
    assert(url.startsWith('https://tmp0.cc/api/file/')&&url.endsWith('/preview'));
    assert.deepEqual(pictures.get(new URL(url).pathname.split('/')[3]),files.get([a,b][i]));
  }
  store.getMediaApiConfig=()=>({providers:[provider]});
  const open=()=>new QueueManager({assetStore:store,comfyBridge:{},broadcast:()=>{}});
  const queue=open();
  queue.jobs.push({id:'job',status:'running',kind:'video',spec,qutuTask:task});
  assert.equal(queue.serializeJob({kind:'video',spec,status:'failed'}).needsImageHost,true);
  queue.saveState();
  const restored=open().jobs[0];
  assert.equal(restored.status,'paused_recovery');
  assert.equal(restored.uncertain,false);
  assert.equal(queue.serializeJob(restored).resumeOnly,true);
  await executeMediaApiJob({...args,spec:{...spec,refImageUrls:['/media/missing.png']},remoteTask:restored.qutuTask});
  assert.equal(posts,1);
  invalidReceipt=true;
  await assert.rejects(executeMediaApiJob(args),/校验不一致/);
  assert.equal(live.size,0);
  invalidReceipt=false;
  invalidPreview=true;
  await assert.rejects(executeMediaApiJob(args),/图片内容不匹配/);
  assert.equal(live.size,0);
  invalidPreview=false;
  failSecond=true;
  await assert.rejects(executeMediaApiJob(args),/限流/);
  assert.equal(live.size,0);
  assert.equal(posts,1);
  failSecond=false;
  rejectJob=true;
  await assert.rejects(executeMediaApiJob(args),/400: invalid reference/);
  const cancel=new AbortController();
  await assert.rejects(executeMediaApiJob({...args,signal:cancel.signal,onProgress:(p,message)=>{if(message==='正在提交视频任务…')cancel.abort()}}),{name:'AbortError'});
  assert.equal(posts,2);
  assert.equal(live.size,0);
  for(const [url,bytes] of files)assert.deepEqual(fs.readFileSync(store.resolveMediaPath(url)),bytes);
  assert.equal(fs.readdirSync(store.mediaDir).length,before.length+2);
  const oldFetch=global.fetch;
  const origin='https://www.qutuai.xyz', id='happywan-480p';
  const fresh={...provider,baseUrl:origin+'/v1/',videoModels:[{id}]};
  const current={...args,provider:fresh,modelId:id,spec:{...spec,mode:'ref2va',modelPreset:'api:demo:'+id,resolution:'480P'}};
  assert(isQutuVideo(fresh,id));
  assert(!isQutuVideo({...fresh,baseUrl:origin+'.example/v1'},id));
  assert(!isQutuVideo({...fresh,baseUrl:'https://example.com/v1'},id));
  assert(isQutuVideo({...fresh,baseUrl:'https://example.com/v1',happyWanFormat:'images'},id));
  assert.throws(()=>normalizedVideoSpec({...current.spec,duration:3},fresh),/最短/);
  assert.equal(normalizedVideoSpec({...current.spec,duration:55},fresh).duration,45);
  let sent=0, checked=0, uploads=0, downloads=0;
  global.fetch=async (url,opts)=>{
    if(url.startsWith('https://tmp0.cc/')){
      if(opts.method==='POST') uploads++;
      return oldFetch(url,opts);
    }
    assert.equal(new URL(url).origin,origin);
    if(url===origin+'/v1/models'){
      checked++;
      const allowed = new Headers(opts.headers).get('authorization')==='Bearer fixture' ? id : 'happywan-720p';
      return Response.json({data:[{id:allowed}]});
    }
    if(url===origin+'/v1/videos'){
      sent++;
      assert.equal(opts.method,'POST');
      const data=JSON.parse(opts.body);
      assert.deepEqual(data,{model:id,seconds:30,ratio:'16:9',images:data.images,prompt:'@图2 走向 @图1'});
      assert.equal(data.images.length,2);
      data.images.forEach((link,i)=>assert.deepEqual(pictures.get(new URL(link).pathname.split('/')[3]),files.get([a,b][i])));
      return Response.json({task_id:'second'});
    }
    if(url===origin+'/v1/videos/second')return Response.json({status:'completed'});
    assert.equal(url,origin+'/v1/videos/second/content');
    downloads++;
    return new Response(clip);
  };
  await assert.rejects(executeMediaApiJob({...current,provider:{...fresh,apiKey:'other'}}),/可选 happywan-720p/);
  assert.equal(uploads,0);
  await executeMediaApiJob(current);
  await executeMediaApiJob({...current,remoteTask:'second'});
  assert.deepEqual([checked,uploads,sent,downloads,live.size],[2,2,1,2,0]);
  const mixed={...current.spec,refImageUrls:[a,b,jpegUrl]};
  for(const variant of ['no-jumbf','original','corrupt','truncated']){
    const temp=temporaryImages();
    jpegResponse=Buffer.from(variant==='original'?jpeg:plain);
    if(variant==='corrupt')jpegResponse[jpegResponse.length-8]^=1;
    if(variant==='truncated')jpegResponse=jpegResponse.subarray(0,-1);
    try{
      const build=qutuBody(mixed,id,store,new Headers(),undefined,temp,undefined,true);
      if(variant==='corrupt'||variant==='truncated'){
        await assert.rejects(build,/本地参考图 3\/3（JPEG）.*图片内容不匹配/);
      }else{
        const body=JSON.parse(await build);
        assert.equal(body.images.length,3);
        assert.equal(body.seconds,30);
        body.images.forEach((link,i)=>assert.deepEqual(pictures.get(new URL(link).pathname.split('/')[3]),files.get(mixed.refImageUrls[i])));
      }
    }finally{
      assert.equal(await temp.close(),true);
      assert.equal(live.size,0);
    }
  }
  assert.equal(sent,1);
  assert.deepEqual(fs.readFileSync(store.resolveMediaPath(jpegUrl)),jpeg);
  // Five local PNGs: two caBX references followed by three with two text chunks.
  // Simulate a host stripping text or recompressing IDAT without touching real media.
  const textChunk=(key,value)=>{
    const data=Buffer.from('iTXt'+key+'\0\0\0\0\0'+value);
    const chunk=Buffer.alloc(data.length+8);
    chunk.writeUInt32BE(data.length-4);
    data.copy(chunk,4);
    chunk.writeUInt32BE(crc32(data),data.length+4);
    return chunk;
  };
  const raw={width:64,height:32,channels:4};
  const rgba=Buffer.alloc(raw.width*raw.height*4,128);
  const encode=pixels=>sharp(pixels,{raw}).png({compressionLevel:0}).toBuffer();
  const png=await sharp(rgba,{raw}).png().toBuffer();
  const tagged=Buffer.concat([png.subarray(0,33),textChunk('note','fixture'),textChunk('app','two'),png.subarray(33)]);
  const extra=['3','4','5'].map(i=>'/media/ref-'+i+'.png');
  for(const url of extra)fs.writeFileSync(store.resolveMediaPath(url),tagged);
  const five={...current.spec,refImageUrls:[a,b,...extra]};
  const recompressed=await encode(rgba);
  const changed=Buffer.from(rgba);
  changed[changed.length-4]++;
  const alpha=Buffer.from(rgba);
  alpha[alpha.length-1]--;
  for(const [variant,response] of [
    ['stripped',png],['lossless',recompressed],['range',recompressed],
    ['pixel',await encode(changed)],['alpha',await encode(alpha)],['truncated',recompressed.subarray(0,-12)]
  ]){
    const temp=temporaryImages();
    const order=[];
    let fullReads=0;
    global.fetch=async(url,opts)=>{
      assert(url.startsWith('https://tmp0.cc/api/'));
      if(opts.method==='DELETE')return oldFetch(url,opts);
      if(opts.method==='POST'){
        const result=await oldFetch(url,opts);
        order.push((await result.clone().json()).fileId);
        return result;
      }
      const fileId=new URL(url).pathname.split('/')[3];
      if(order.indexOf(fileId)<2)return oldFetch(url,opts);
      assert.deepEqual(pictures.get(fileId),png);
      assert.equal(opts.redirect,'error');
      assert(!new Headers(opts.headers).has('authorization'));
      const bytes=fileId===order[2]?response:png;
      const headers={'content-type':'image/png'};
      if(!opts.headers.Range)fullReads++;
      else if(variant==='range'&&fileId===order[2]){
        const count=Number(opts.headers.Range.split('-')[1])+1;
        return new Response(bytes.subarray(0,count),{status:206,headers:{...headers,'content-range':'bytes 0-'+(count-1)+'/'+bytes.length}});
      }
      return new Response(bytes,{headers});
    };
    try{
      const build=qutuBody(five,id,store,new Headers(),undefined,temp,undefined,true);
      if(['pixel','alpha','truncated'].includes(variant)){
        await assert.rejects(build,/本地参考图 3\/5（PNG）.*图片内容不匹配/);
        assert.equal(order.length,3);
      }else{
        const body=JSON.parse(await build);
        assert.equal(body.images.length,5);
        assert.deepEqual(body.images.map(link=>new URL(link).pathname.split('/')[3]),order);
      }
      assert.equal(fullReads,variant==='stripped'?0:1);
    }finally{
      assert.equal(await temp.close(),true);
      assert.equal(live.size,0);
    }
  }
  for(const url of extra)assert.deepEqual(fs.readFileSync(store.resolveMediaPath(url)),tagged);
  console.log('PASS 5 PNGs: text stripping, lossless re-encode, 206, wrong pixels/alpha, truncation, cleanup');
  const settings=new AssetStore(path.join(dataDir,'settings'));
  settings.upsertMediaApiProvider({...fresh,secretKey:'other',extraHeaders:{test:'fixture'}});
  assert.throws(()=>settings.upsertMediaApiProvider({id:fresh.id,baseUrl:provider.baseUrl}),/不会沿用/);
  settings.upsertMediaApiProvider({id:fresh.id,baseUrl:provider.baseUrl,apiKey:'replacement'});
  const saved=settings.getMediaApiConfig().providers.find(p=>p.id===fresh.id);
  assert.equal(saved.secretKey,'');
  assert.deepEqual(saved.extraHeaders,{});
  console.log('PASS Qutu hosted URLs, order, media types, recovery, cleanup and local limits');

  // A managed local file must go straight to the selected Qutu host. Refuse all
  // other traffic and decode the actual multipart wire representation locally.
  const kling = 'qm-kling-4.5-480p-30s';
  const direct = {...fresh,baseUrl:origin,videoModels:[{id:kling}],extraHeaders:{'content-type':'application/json','content-length':'2'}};
  const input = {...spec, modelPreset:'api:demo:'+kling, mode:'flf2v',
    prompt:'雨后', refImageUrls:[b,a], firstFrameUrl:a, lastFrameUrl:b, qutuKlingOrderedRefs:true};
  const traffic=[];
  let order;
  global.setTimeout=(fn,ms,...rest)=>originalTimer(fn,ms===4000?1:ms,...rest);
  global.fetch=async(url,opts)=>{
    traffic.push((opts.method||'GET')+' '+url);
    if (url===origin+'/v1/models') return Response.json({data:[{id:kling}]});
    if (url===origin+'/v1/videos'){
      assert.equal(opts.method,'POST');
      assert.equal(opts.redirect,'error');
      const http = new Request(url,opts);
      assert.equal(http.headers.get('content-length'),null);
      assert.match(http.headers.get('content-type'),/^multipart\/form-data; boundary=/);
      const parts=(await http.formData()).getAll('input_reference');
      assert.equal(parts.length,2);
      for(const [i,part] of parts.entries()){
        assert.equal(part.name,'reference-'+(i+1)+'.png');
        assert.deepEqual(Buffer.from(await part.arrayBuffer()),files.get([a,b][i]));
      }
      return Response.json({task_id:'offline-one'});
    }
    if(url===origin+'/v1/videos/offline-one')return Response.json({status:'completed'});
    if(url===origin+'/v1/videos/offline-one/content')return new Response(clip);
    throw Error('unexpected request');
  };
  const runDirect = remoteTask=>executeMediaApiJob({
    provider:direct, modelId:kling, spec:input, assetStore:store, remoteTask,
    signal:new AbortController().signal, onRemoteTask:id=>{order=id}
  });
  assert.equal((await runDirect()).mediaType,'video');
  assert.equal(order.id,'offline-one');
  await runDirect(JSON.parse(JSON.stringify(order)));
  assert.deepEqual(traffic,[
    'GET '+origin+'/v1/models','POST '+origin+'/v1/videos',
    'GET '+origin+'/v1/videos/offline-one','GET '+origin+'/v1/videos/offline-one/content',
    'GET '+origin+'/v1/videos/offline-one','GET '+origin+'/v1/videos/offline-one/content'
  ]);
  assert.deepEqual(input.refImageUrls,[b,a]);
  console.log('PASS Qutu Kling local multipart, managed file order, no image host, one POST and resume');

}finally{
  global.fetch=originalFetch;
  global.setTimeout=originalTimer;
  fs.rmSync(dataDir,{recursive:true,force:true});
}
