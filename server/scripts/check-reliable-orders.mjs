import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {executeMediaApiJob} from '../src/mediaApiService.js';
import {videoFixture} from './testClip.mjs';

const mediaDir=fs.mkdtempSync(path.join(os.tmpdir(),'qiyu-retry-'));
const provider={id:'mock',enabled:true,baseUrl:'https://offline.invalid/v1',protocol:'openai_compat',apiKey:'offline',name:'fixture'};
const refs=['data:image/png;base64,QUFBQQ==','data:image/png;base64,QkJCQg=='];
const request=(spec,options={})=>executeMediaApiJob({provider,modelId:'gpt-image-1',spec,assetStore:{mediaDir},...options});
const realFetch=global.fetch;
const delay=global.setTimeout;
try{
  const calls=[];
  global.fetch=async(url,opts)=>{
    calls.push([new URL(url).pathname,opts.body.getAll('image[]').length]);
    throw new DOMException('simulated timeout','TimeoutError');
  };
  await assert.rejects(request({kind:'image',prompt:'demo',refImageUrls:refs}),/timeout/);
  assert.deepEqual(calls,[['/v1/images/edits',2]]);
  await assert.rejects(request({kind:'video',mode:'ref2va',refImageUrls:refs}),/多张参考图/);
  for (const protocol of ['kling','volcengine_ark','dashscope_wan','minimax_hailuo','gemini','tela']) {
    const inputs = ['gemini','tela'].includes(protocol) ? Array.from({length:7},(_,i)=>refs[0]+i) : refs;
    await assert.rejects(request({kind:'image',refImageUrls:inputs},{provider:{...provider,protocol}}),/未提交生成/);
  }
  await assert.rejects(request({kind:'image',refImageUrls:refs},{modelId:'imagen-test',provider:{...provider,protocol:'gemini'}}),/仅发送文字/);
  assert.equal(calls.length,1);
  console.log('PASS no duplicate submission after timeout; no silent drop of extra references');
  let submitted=0,remoteTask,phase=0;
  global.setTimeout=(cb,ms,...args)=>delay(cb,ms===4000?1:ms,...args);
  global.fetch=async(url,opts)=>{
    if(opts?.method==='POST'){submitted++;return Response.json({id:'fixture-01'})}
    if(phase===0)throw Error('disconnected');
    if(String(url).endsWith('/fixture-01'))return Response.json({status:'completed',video_url:'https://offline.invalid/result'});
    if(phase===1)return new Response('<html>'+ 'error '.repeat(50)+'</html>',{headers:{'Content-Type':'text/html'}});
    return new Response(videoFixture);
  };
  const run=()=>request({kind:'video',mode:'t2v',prompt:'demo'},{remoteTask,onRemoteTask:id=>{remoteTask=id}});
  await assert.rejects(run(),/disconnected/);
  assert.equal(remoteTask.id,'fixture-01');
  remoteTask=JSON.parse(JSON.stringify(remoteTask));
  phase=1;
  await assert.rejects(run(),/网页/);
  assert.deepEqual(fs.readdirSync(mediaDir),[]);
  phase=2;
  const out=await run();
  assert.equal(out.width,64);
  assert.equal(submitted,1);
  assert.equal(fs.readdirSync(mediaDir).length,1);
  console.log('PASS resume query, reject HTML, download valid MP4, exactly 1 POST');
}finally{
  global.fetch=realFetch;global.setTimeout=delay;
  fs.rmSync(mediaDir,{recursive:true,force:true});
}
