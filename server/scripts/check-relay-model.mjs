import assert from 'node:assert/strict';
import sharp from 'sharp';
import {isQutuKling,isQutuVideo,planKlingReferences} from '../src/qutuVideo.js';
import { executeMediaApiJob, normalizedVideoSpec, testMediaApiProvider } from '../src/mediaApiService.js';
import { videoEntry } from '../src/modelDuration.js';

// Simulate the authenticated list and both independent 403 responses. No real traffic.
const oldId = 'kling-4.5-480p-30s';
const modelId = 'qm-' + oldId;
const baseUrl = 'https://www.qutuai.xyz/v1';
const channel = id => ({ id:'fixture', protocol:'openai_compat', enabled:true,
  name:'fixture', apiKey:'fixture', baseUrl, videoModels:[{id}] });
const first = 'https://example.com/open.png';
const last = 'https://example.com/end.jpg';
const pair = await Promise.all(['red','blue'].map(background => sharp({
  create:{width:3,height:3,channels:3,background}
}).png().toBuffer()));
const inline = pair.map(buffer=>'data:image/png;base64,'+buffer.toString('base64'));
const request = id => ({ provider:channel(id), modelId:id, signal:new AbortController().signal,
  spec:{ kind:'video', mode:'flf2v', modelPreset:'api:fixture:'+id, duration:30, resolution:'544P',
    prompt:'雨后', aspect:'9:16', firstFrameUrl:first, lastFrameUrl:last, refImageUrls:[first,last] } });
const calls = [];
const previous = globalThis.fetch;
let rejection = '账户余额或可用额度不足，请充值或检查账户额度后重试';
// The request ID must not include the mock credential, which the relay now redacts.
let payload;
let status=403;
let allowed=modelId;
let posted;
const approved=(overrides={},id=modelId)=>{
  const job=request(id);
  return {...job,spec:{...job.spec,qutuKlingOrderedRefs:true,...overrides}};
};
globalThis.fetch = async (url, opts={}) => {
  const call = (opts.method || 'GET')+' '+url;
  calls.push(call);
  if (call === 'GET '+baseUrl+'/models') return Response.json({data:[{id:allowed}]});
  if (call === 'POST '+baseUrl+'/videos' || call === 'POST https://other.example/v1/videos') {
    posted = new Request(url,opts);
    payload = typeof opts.body==='string' ? await posted.json() : await posted.formData();
    return Response.json({error:{message:rejection+' (request id: exampleReq_123)'}},{status});
  }
  throw Error('Unexpected call: '+call);
};
try {
  const wrong = await testMediaApiProvider(channel(oldId));
  assert.equal(wrong.ok,false);
  assert.ok(wrong.error.includes(modelId));
  const ok = await testMediaApiProvider(channel(modelId));
  assert.equal(ok.ok,true);
  assert.match(ok.message,/未验证生成额度/);
  calls.length = 0;
  await assert.rejects(executeMediaApiJob(request(oldId)),/可选 qm-kling-4\.5-480p-30s/);
  assert.deepEqual(calls,['GET '+baseUrl+'/models']);
  const stale = request(oldId);
  stale.provider = channel(modelId);
  await assert.rejects(executeMediaApiJob(stale),/重新选择/);
  assert.equal(calls.length,1);
  const {spec,provider} = request(modelId);
  assert.equal(videoEntry(modelId).maxDurationSec,30);
  assert.equal(videoEntry(modelId).maxReferences,2);
  assert.equal(normalizedVideoSpec({...spec,duration:60},provider).duration,30);
  assert.throws(()=>normalizedVideoSpec({...spec,duration:3},provider),/最短 4 秒/);
  assert.throws(()=>normalizedVideoSpec({...spec,refImageUrls:[first,last,'third']},provider),/上限 2/);
  calls.length = 0;
  await assert.rejects(executeMediaApiJob(request(modelId)),/首尾帧映射/);
  assert.deepEqual(calls,['GET '+baseUrl+'/models']);
  calls.length = 0;
  await assert.rejects(executeMediaApiJob(approved()),err =>
    err.status === 403 && /原因未确认/.test(err.message) && !/请充值/.test(err.message) && /exampleReq_123/.test(err.message));
  assert.deepEqual(calls,['GET '+baseUrl+'/models','POST '+baseUrl+'/videos']);
  assert.deepEqual(payload,{model:modelId,prompt:'雨后',seconds:30,ratio:'9:16',images:[first,last]});
  assert.equal(posted.redirect,'error');
  assert.match(posted.headers.get('content-type'),/application\/json/);
  assert.equal(spec.resolution,'544P');
  rejection = 'This token has no access to model '+modelId;
  calls.length = 0;
  await assert.rejects(executeMediaApiJob(approved()),/拒绝访问模型.*exampleReq_123/);
  assert.deepEqual(calls,['GET '+baseUrl+'/models','POST '+baseUrl+'/videos']);
  console.log('PASS exact ID, stale models, frame consent, JSON URL fields, and distinct 403 errors');
  status=400;
  rejection='请求参数不符合要求';
  const denied = async (changes, id=modelId) => {
    calls.length=0;
    await assert.rejects(executeMediaApiJob(approved(changes,id)),/HTTP 400.*参数.*exampleReq_123/);
    assert.deepEqual(calls,['GET '+baseUrl+'/models','POST '+baseUrl+'/videos']);
  };
  await denied({refImageUrls:[last,first]});
  assert.deepEqual(payload.images,[first,last]);
  await denied({mode:'ref2va',refImageUrls:[last,first]});
  assert.deepEqual(payload.images,[last,first]);
  await denied({mode:'t2v',refImageUrls:[],firstFrameUrl:null,lastFrameUrl:null});
  assert.equal('images' in payload,false);
  await denied({mode:'i2v',refImageUrls:[first],lastFrameUrl:null});
  assert.deepEqual(payload.images,[first]);
  const local={firstFrameUrl:inline[0],lastFrameUrl:inline[1],refImageUrls:inline};
  await denied(local);
  assert.equal(posted.redirect,'error');
  assert.match(posted.headers.get('content-type'),/^multipart\/form-data; boundary=/);
  assert.deepEqual([...payload.keys()],['model','prompt','seconds','ratio','input_reference','input_reference']);
  assert.equal(payload.get('seconds'),'30');
  const parts=payload.getAll('input_reference');
  for(let i=0;i<2;i++) {
    assert.equal(parts[i].type,'image/png');
    assert.equal(parts[i].name,'reference-'+(i+1)+'.png');
    assert.deepEqual(Buffer.from(await parts[i].arrayBuffer()),pair[i]);
  }
  await denied({mode:'i2v',firstFrameUrl:inline[0],refImageUrls:[inline[0]],lastFrameUrl:null});
  assert.equal(payload.getAll('input_reference').length,1);
  assert.throws(()=>planKlingReferences({...spec,...local,mode:'ref2va'}),/双文件/);
  assert.throws(()=>planKlingReferences({...spec,mode:'ref2va',lastFrameUrl:null,refImageUrls:[first,inline[0]]}),/混传/);
  assert.throws(()=>planKlingReferences({...spec,mode:'ref2va',refAudioUrl:'audio.wav'}),/移除音视频/);
  assert.throws(()=>planKlingReferences({...spec,mode:'ref2va',prompt:'  '}),/提示词/);
  assert.throws(()=>planKlingReferences({...spec,mode:'ref2va',firstFrameUrl:null,refImageUrls:['http://127.0.0.1/a.png',last]}),/公开读取/);
  assert.throws(()=>planKlingReferences({...spec,refImageUrls:[last,first],qutuKlingOrderedRefs:true,prompt:'@图1'}),/编号冲突/);
  assert.equal(isQutuVideo(provider,modelId),false);
  for (const videoFormat of ['auto','images','multipart','legacy_frames','json_images']) {
    const task = request(modelId);
    task.provider.videoFormat = videoFormat;
    assert.equal(isQutuVideo(task.provider,modelId),false);
    calls.length=0;
    await assert.rejects(executeMediaApiJob(task),/首尾帧映射/);
    assert.deepEqual(calls,['GET '+baseUrl+'/models']);
    task.spec={...task.spec,...local,qutuKlingOrderedRefs:true,qutuImageHost:'tmp0.cc'};
    calls.length=0;
    await assert.rejects(executeMediaApiJob(task),/HTTP 400.*参数/);
    assert.deepEqual(calls,['GET '+baseUrl+'/models','POST '+baseUrl+'/videos']);
    assert.equal(payload.getAll('input_reference').length,2);
  }
  const savedTimer = globalThis.setTimeout, savedFetch = globalThis.fetch;
  try {
    calls.length=0;
    globalThis.setTimeout=(fn,ms,...args)=>savedTimer(fn,ms===5000?1:ms,...args);
    globalThis.fetch=async (url,opts)=>{
      calls.push((opts.method||'GET')+' '+url);
      return Response.json({status:'failed',message:'mock terminal status'});
    };
    await assert.rejects(executeMediaApiJob({...request(modelId),remoteTask:'old-order'}),/mock terminal status/);
    assert.deepEqual(calls,['GET '+baseUrl+'/videos/old-order']);
  } finally {
    globalThis.fetch=savedFetch;
    globalThis.setTimeout=savedTimer;
  }
  assert.equal(isQutuKling({...provider,baseUrl:'https://www.qutuai.xyz.example/v1'},modelId),false);
  assert.equal(isQutuKling({...provider,protocol:'kling'},modelId),false);
  assert.equal(isQutuKling({...provider,baseUrl:'https://api.qutu.ltd/v1'},modelId),false);
  const gm='gm-'+oldId;
  calls.length=0;
  await assert.rejects(executeMediaApiJob(approved({},gm)),/当前密钥的模型列表没有/);
  assert.deepEqual(calls,['GET '+baseUrl+'/models']);
  allowed=gm;
  await denied({},gm);
  assert.equal(payload.model,gm);
  allowed=modelId;
  status=404;
  calls.length=0;
  await assert.rejects(executeMediaApiJob(approved()),/HTTP 404/);
  assert.deepEqual(calls,['GET '+baseUrl+'/models','POST '+baseUrl+'/videos']);
  status=403;
  rejection='This token has no access to model';
  calls.length=0;
  const other = request(modelId);
  other.provider.baseUrl='https://other.example/v1';
  other.spec={...other.spec,...local};
  await assert.rejects(executeMediaApiJob(other),/拒绝访问模型/);
  assert.deepEqual(calls,['POST https://other.example/v1/videos']);
  assert.equal(payload.first_frame_image,inline[0]);
  assert.equal(payload.last_frame_image,inline[1]);
  assert.equal(payload.image,inline[0]);
  assert.equal(payload.duration,30);
  assert.equal('images' in payload,false);
  console.log('PASS direct file encoding, frame/reference order, no implicit format retries, provider isolation');
} finally {
  globalThis.fetch = previous;
}
