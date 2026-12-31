import assert from 'node:assert/strict';
import {estimate} from '../../web/src/queueEstimate.ts'
import {queuePolicy,retryTransient} from '../src/queueV2.js'
import {breakdownScript} from '../src/scriptEngine.js'
import {localVlm} from '../src/localVlmService.js'
global.fetch=async()=>{throw Error('offline')}
localVlm.chatText=async()=>null
const story='场景：车站\n小李：别走。还有一句话。\n火车进站。\n场景：旧宅\n门开了。\n小王：我回来了。'
const r=await breakdownScript({story,shotCount:4,targetDurationSec:23})
assert.equal(r.totalDurationSec,23)
assert.deepEqual(r.shots.map(x=>x.location),['车站','车站','旧宅','旧宅'])
assert.match(r.shots[0].dialogueAudio,/别走。还有一句话。/)
// An establishing shot can reference a real location but must not inherit a character.
assert.equal(r.shots[2].character,'')
assert.equal(r.shots[2].recommendedMode,'ref2va')
const empty=await breakdownScript({story:'灯光熄灭。门开了。',shotCount:2,targetDurationSec:10})
assert.deepEqual(empty.shots.map(s=>[s.character,s.location,s.recommendedMode]),[['','','t2v'],['','','i2v']])
assert(!empty.bible.locations?.length)
const demo=await breakdownScript({story:'雨夜，旧车站即将关闭。林夏匆忙赶到检票口，把一张旧车票递给小满。小满翻过车票，看见背面写着十年前的约定。两人抬头相视，末班车驶过。',shotCount:6,targetDurationSec:30})
assert.equal(demo.shots.find(s=>s.description?.includes('递给小满') || s.visual?.includes('递给小满') || s.action?.includes('递给小满'))?.character,'林夏、小满')
const names=await breakdownScript({story:'小雨站在窗边。阿杰向她挥手。小雨回头。',shotCount:3,targetDurationSec:15})
assert.deepEqual(names.shots.map(s=>s.character),['小雨','阿杰','小雨'])
const drizzle=await breakdownScript({story:'小雨在窗前飘落。夜色渐深。',shotCount:2,targetDurationSec:10})
assert(!drizzle.bible.characters.some(c=>c.name==='小雨'))
assert(!r.bible.characters.some(x=>x.name==='场景'))
const long=await breakdownScript({story:Array.from({length:64},(_,i)=>'场景：房间'+i+'\n小李：编号'+i+'。再见。').join('\n'),shotCount:64,targetDurationSec:373})
assert.equal(long.totalDurationSec,373)
long.shots.forEach((s,i)=>{assert.equal(s.location,'房间'+i);assert(s.dialogueAudio.includes('编号'+i+'。再见。'))})
console.log('PASS scene, dialogue, 64 shots across six batches, exact duration')
const sample={kind:'video',modelPreset:'h3',workload:'544P',status:'completed',elapsedSec:80}
const jobs=[sample,{...sample,elapsedSec:100},{...sample,elapsedSec:9999,workload:'4K'},{...sample,status:'queued'}]
assert.match(estimate(jobs,0),/90 秒/)
assert.match(estimate(jobs,0,true),/暂停/)
assert.match(estimate(jobs,0,true,90000),/3 分钟/)
assert.doesNotMatch(estimate([...jobs,{...sample,workload:'new',status:'queued'}],0),/完成/)
assert.match(estimate([{...sample,status:'running',progress:50,startedAt:1000}],31000),/30 秒/)
console.log('PASS ETA workload, time, progress, partial, paused and scheduled')
if(process.platform==='win32'){
 const now=Date.now
 let time=1000
 Date.now=()=>time
 try{
 for(const action of ['sleep','shutdown']){
  for(const condition of ['ok','fail','external','added','cancel','pause','cloud','offline']){
   let request,executed=[]
   const q={jobs:[{id:'1',status:'running'}]}, bridge={mode:'local',engineQueue:async()=>({running:[],pending:[]})}
   const check=queuePolicy((k,f)=>request=f,q,bridge,async a=>executed.push(a))
   assert.throws(()=>request({action,ids:['1']}))
   request({action,ids:['1'],confirm:'confirm-'+action})
   q.jobs[0].status='completed'
   await check()
   assert.equal(request({}).remaining,60)
   time+=59000;await check();assert.equal(executed.length,0)
   if(condition==='fail')q.jobs[0].status='failed'
   if(condition==='external')bridge.engineQueue=async()=>({running:[1],pending:[]})
   if(condition==='added')q.jobs.push({id:'2',status:'queued'})
   if(condition==='pause')q.paused=true
   if(condition==='cancel')request({action:'cancel'})
   if(condition==='cloud')bridge.mode='cloud'
   if(condition==='offline')bridge.engineQueue=async()=>{throw Error('offline')}
   time+=1000;await check();await check()
   assert.deepEqual(executed,condition==='ok'?[action]:[])
   assert.equal(request({}).action,'')
  }
 }
 }finally{Date.now=now}
 console.log('PASS 16 power simulations without OS operations')
}
const q={retryLimit:2,saveState(){},broadcastQueue(){}},err=Error('ECONNREFUSED')
const job={}
for(let i=0;i<2;i++){assert(retryTransient(q,job,err,false));clearTimeout(q.waitingRetry)}
assert(!retryTransient(q,job,err,false))
for(const opts of [{promptId:'already'},{uncertain:true},{}])assert(!retryTransient(q,opts,err,!Object.keys(opts).length))
console.log('PASS retry limits and uncertain job protection')
