import assert from 'node:assert/strict';
import { executeMediaApiJob, normalizedVideoSpec } from '../src/mediaApiService.js';
import { advertisedLimit, modelLimit, videoEntry } from '../src/modelDuration.js';
import { QueueManager } from '../src/queueManager.js';
import { alignMiniMaxFrames } from '../src/workflowBuilder.js';

const relay = { id:'relay', protocol:'openai_compat', baseUrl:'https://example.invalid/v1' };
const local = { id:'local', protocol:'tela', baseUrl:'http://localhost:8080/v1' };
const providers = [relay, local];
const video = (modelPreset, duration) => ({kind:'video', modelPreset, duration});
const q = Object.assign(Object.create(QueueManager.prototype), {
  jobs: [], assetStore: { getMediaApiConfig: () => ({providers}) },
  saveState() {}, broadcastQueue() {}, pump() {}, serializeJob: job => job,
});
q.enqueue(video('api:relay:model:v2', 60));
q.enqueueChain([video('custom:demo', 60), video('api:local:h3', 55), video('api:relay:m', 45),
  video('h3-fl2va-turbo8', 60), video('api:relay:m', 98)]);
assert.deepEqual(q.jobs.map(j => j.spec.duration),[60,15,15,45,15,60]);
assert.equal(normalizedVideoSpec(video('x', NaN),relay).duration,5);
assert.equal(normalizedVideoSpec({kind:'image',duration:80},relay).duration,80);
assert.equal(alignMiniMaxFrames(60),alignMiniMaxFrames(15));

assert.equal(advertisedLimit({description:'仅720p；4–45秒，最多50张参考图'}), 45);
assert.equal(advertisedLimit({description:'参考视频最长10秒'}), undefined);
assert.equal(advertisedLimit({description:'仅720p；10图 3音频 0视频；2–16秒整数，默认5秒'}), 16);
assert.equal(advertisedLimit({description:'30图 10音频 0视频 时长范围4~30秒'}), 30);
assert.equal(advertisedLimit({description:'30图 10音频 0视频 卡脸 输出4–30秒整数；参考视频最长10秒'}), 30);
assert.equal(advertisedLimit({description:'720p 时长可选 5 10 15 30秒'}), 30);
assert.equal(advertisedLimit({description:'输出4–30秒，输出4–45秒'}), undefined);
assert.equal(advertisedLimit({description:'仅参考视频时长范围4~30秒；请求超时上限50秒'}), undefined);
assert.equal(advertisedLimit({capabilities:{video:{supported_durations:[5,10,'20s']}}}), 20);
assert.equal(advertisedLimit({parameters:{duration:{maximum:120}}}), 60);
assert.equal(modelLimit('xo-happywan-720p',{max_duration:30}),30);
assert.equal(modelLimit('mm-happywan-x2',{},'480P'),40);
assert.equal(modelLimit('mm-happywan-x2',{},'720P'),20);
assert.equal(videoEntry({id:'xo-happywan-720p'}).maxDurationSec,45);
relay.videoModels = [{id:'foo:v2',maxDurationSec:12}];
q.enqueueChain([video('api:relay:xo-happywan-720p',60),video('api:relay:foo:v2',60),video('api:relay:unknown',60),video('custom:x',60)]);
assert.deepEqual(q.jobs.slice(-4).map(j => j.spec.duration),[45,12,60,15]);
const original = global.fetch;
try {
  let request;
  global.fetch = async (url, options) => {
    request = JSON.parse(options.body);
    return Response.json({message:'captured'}, {status:400});
  };
  await assert.rejects(executeMediaApiJob({provider:{...relay,enabled:true,apiKey:'fixture'},modelId:'xo-happywan-720p',spec:video('demo',60)}),/captured/);
  assert.equal(request.duration,45);
  assert.equal(request.seconds,'45');
  for (const [protocol, read] of Object.entries({
    openai_compat: body => body.duration,
    volcengine_ark: body => Number(body.content[0].text.match(/--dur (\d+)/)[1]),
    kling: body => Number(body.duration),
    dashscope_wan: body => body.parameters.duration,
    minimax_hailuo: body => body.duration,
    gemini: body => body.parameters.durationSeconds,
    tela: body => body.seconds,
  })) {
    const provider = { ...relay, enabled:true, protocol, apiKey:'fixture',secretKey:'fixture' };
    for (const duration of [30,45,60,61]) {
      request = null;
      await assert.rejects(executeMediaApiJob({provider,modelId:'demo',spec:video('demo',duration)}),/captured/);
      assert.equal(read(request),Math.min(duration,60),protocol);
      if(protocol==='openai_compat') assert.equal(request.seconds,String(Math.min(duration,60)));
    }
    console.log('PASS',protocol);
  }
  await assert.rejects(executeMediaApiJob({provider:{...local, enabled:true},modelId:'h3',spec:video('demo',60)}),/captured/);
  assert.equal(request.seconds,15);
  assert.equal(request.frames,alignMiniMaxFrames(15));
  console.log('PASS local Tela, local workflow and mixed queue');
} finally {
  global.fetch=original;
}
