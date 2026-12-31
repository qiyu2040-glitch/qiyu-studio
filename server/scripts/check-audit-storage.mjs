import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {AssetStore} from '../src/assetStore.js'
import {AgentTaskManager} from '../src/agentTaskManager.js'
import {SkillManager} from '../src/skillManager.js'
const tests=[]
const test=(name,run)=>tests.push([name,run])
const diskFull=()=>{throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'})}
for(const [name,run] of Object.entries({
  add:s=>s.addAsset({url:'/media/2.png'}),group:s=>s.addAssets([{url:'/media/2.png'},{url:'/media/3.png'}]),
  bookmark:s=>s.toggleAssetSaved('unit',true),remove:s=>s.deleteAsset('unit'),import:s=>s.importAssets([{url:'/media/new.png'}]),
  character:s=>s.upsertCharacter({name:'x'}),characterDelete:s=>s.deleteCharacter('char-lin'),
  skill:s=>s.upsertSkill({name:'x'}),skillDelete:s=>s.deleteSkill('s'),
  cache:s=>s.saveCacheSettings({unloadModelsOnClear:true}),autosave:s=>s.saveAutosaveSettings({maxFiles:12}),
  llm:s=>s.saveLlmConfig({model:'mock'}),concurrency:s=>s.setMediaApiConcurrency(6)
}))test('ENOSPC rollback '+name,s=>{
 const snap=structuredClone(s.db),save=s.save.bind(s)
 s.save=diskFull
 assert.throws(()=>run(s),/ENOSPC/)
 assert.deepEqual(s.db,snap)
 save()
 assert.deepEqual(new AssetStore(s.dataDir).db,JSON.parse(JSON.stringify(snap)))
})
test('batch order, ownership, single write',s=>{
 let n=0;const save=s.save.bind(s);s.save=()=>{n++;save()}
 const input=Array.from({length:8},(_,i)=>({url:'/media/'+i+'.jpg',projectId:'other',projectName:'Other'}))
 const out=s.addAssets(input)
 assert.deepEqual(out.map(x=>x.url),input.map(x=>x.url))
 assert.equal(n,1);assert.deepEqual(new AssetStore(s.dataDir).db.assets.slice(0,8),[...out].reverse())
})
test('invalid save rejected',s=>{
 const current=s.getProject();for(const p of [{},{nodes:null},{canvases:[null]},{canvases:[{nodes:'bad'}]}]){
  assert.throws(()=>s.saveProject(p));assert.deepEqual(s.getProject(),current)
 }
})
test('single and batch delete respect stale lists',s=>{
 const current=s.db;assert.throws(()=>s.deleteAssets(['unit','missing']))
 assert.equal(s.db,current);assert.equal(s.deleteAssets(['unit','unit']).length,1)
 assert.equal(s.db.assetTrash.length,1);assert.equal(s.db.deletedSampleUrls.length,1)
})
test('metadata reads reuse, invalidate on change/delete',s=>{
 const a=s.createAutosaveSnapshot(s.getProject()).snapshot
 const file=path.join(s.autosavesDir,a.filename),raw=JSON.parse(fs.readFileSync(file))
 let reads=0;const orig=fs.readFileSync
 try{fs.readFileSync=(f,...args)=>{if(f===file)reads++;return orig(f,...args)}
 s.listAutosaveSnapshots();s.listAutosaveSnapshots();assert.equal(reads,0)
 fs.writeFileSync(file,JSON.stringify({...raw,projectName:'changed'}));assert.equal(s.listAutosaveSnapshots()[0].projectName,'changed')
 fs.unlinkSync(file);assert.equal(s.listAutosaveSnapshots().length,0)
 }finally{fs.readFileSync=orig}
})
test('corrupt snapshot cannot overwrite graph',s=>{
 const file=path.join(s.autosavesDir,'autosave_invalid.json')
 fs.writeFileSync(file,JSON.stringify({project:{canvases:[null]}}))
 const prev=s.getProject()
 assert.throws(()=>s.restoreAutosaveSnapshot(path.basename(file),prev))
 assert.deepEqual(s.getProject(),prev)
})
test('provider origin changes require fresh input',s=>{
 s.saveLlmConfig({apiKey:'synthetic',baseUrl:'https://local.invalid/v1'})
 assert.throws(()=>s.saveLlmConfig({baseUrl:'https://mock.invalid/v1'}))
 assert.equal(s.getLlmConfig().baseUrl,'https://local.invalid/v1')
 s.saveLlmConfig({baseUrl:'https://local.invalid/v2'});assert.equal(s.getLlmConfig().apiKey,'synthetic')
 s.saveLlmConfig({baseUrl:'https://mock.invalid/v2',clearApiKey:true});assert.equal(s.getLlmConfig().apiKey,'')
})
test('Agent retains interrupted active jobs beyond history cap',s=>{
 const tasks=Array.from({length:33},(_,i)=>({id:'i'+i,status:i>=30?'running':'completed'}))
 fs.writeFileSync(path.join(s.dataDir,'agent_tasks.json'),JSON.stringify({tasks}))
 const a=new AgentTaskManager(s.dataDir)
 assert.equal(a.tasks.filter(t=>t.status==='error').length,3)
})
test('Agent does not overwrite damaged history or start untracked work',async s=>{
 const f=path.join(s.dataDir,'agent_tasks.json');fs.writeFileSync(f,'{')
 const a=new AgentTaskManager(s.dataDir);let runs=0
 assert.throws(()=>a.startTask({runner:()=>{runs++}}));await Promise.resolve()
 assert.equal(runs,0);assert.equal(fs.readFileSync(f,'utf8'),'{')
})
test('Agent cannot start if task journal fails',async s=>{
 const a=new AgentTaskManager(s.dataDir)
 fs.mkdirSync(a.persistPath+'.tmp')
 let starts=0;assert.throws(()=>a.startTask({runner:()=>{starts++}}))
 await Promise.resolve();assert.equal(starts,0);assert.equal(a.tasks.length+a.controllers.size+a.subscribers.size,0)
})
test('Agent duplicate active message and late response after cancellation',async s=>{
 const a=new AgentTaskManager(s.dataDir);let calls=0,finish
 const req={sessionId:'local',userMessageId:'same',runner:async()=>{calls++;return new Promise(r=>{finish=r})}}
 const first=a.startTask(req),second=a.startTask(req);await Promise.resolve()
 assert.equal(first.id,second.id);assert.equal(calls,1);a.cancelTask(first.id)
 finish({reply:'late'});await new Promise(r=>setImmediate(r))
 assert.equal(a.getTask(first.id).status,'cancelled')
})
test('Agent history size bound on a single oversized event',async s=>{
 const a=new AgentTaskManager(s.dataDir)
 const x=a.startTask({runner:async emit=>{emit({type:'thinking_delta',delta:'a'.repeat(210000)});return {reply:'ok'}}})
 await new Promise(r=>setImmediate(r));assert.equal(a.getTask(x.id).thinking.length,120000)
})
let failed=0
for(const [name,run] of tests){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qiyu-data-check-'))
 try{
  const s=new AssetStore(dir)
  s.saveProject({projectName:'baseline',canvases:[{id:'a',nodes:[]}]})
  s.addAsset({id:'unit',url:'/media/sample_a.mp4'});s.upsertSkill({id:'s'})
  await run(s,new SkillManager(path.join(dir,'skills')));console.log('PASS',name)
 }catch(e){failed++;console.log('FAIL',name,e.message.split('\n')[0])}
 finally{fs.rmSync(dir,{force:true,recursive:true})}
}
console.log({tests:tests.length,failed});if(failed)process.exitCode=1
