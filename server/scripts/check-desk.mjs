import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {AssetStore} from '../src/assetStore.js'
import {localStudio} from '../src/localStudio.js'
const root=fs.mkdtempSync(path.join(os.tmpdir(),'desk-fixture-'))
const assets=new AssetStore(root)
assets.saveProject({projectName:'demo',nodes:[]})
const id=assets.currentProjectId()
assets.changeProject({action:'delete',currentId:id})
const a=assets.addAsset({url:'/media/demo.png',name:'demo'})
assets.deleteAsset(a.id)
const routes={}
const jobs=['X','Y','X'].map((modelPreset,i)=>({spec:{modelPreset},id:String(i),status:'queued'}))
const q={jobs,saveState(){},list(){return this.jobs},broadcastQueue(){},pump(){}}
localStudio({get(){},post(k,fn){routes[k]=fn}},q,{},null,assets)
async function post(name,body){
 let error=false
 await routes['/api/local/'+name]({body},{status(){error=true;return this},json(data){assert(!error,data.error)}})
}
await post('trash',{kind:'projects',id})
await post('trash',{kind:'assets',id:a.id})
const saved=new AssetStore(root)
assert(saved.listProjects().some(p=>p.id===id))
assert(saved.db.assets.some(x=>x.id===a.id))
await post('queue',{action:'group'})
assert.deepEqual(q.jobs.map(j=>j.id),['0','2','1'])
await post('queue',{action:'schedule',before:String(Date.now()+120)})
assert(q.paused)
await new Promise(r=>setTimeout(r,200))
assert(!q.paused)
console.log('PASS project and asset restore, workflow ordering, timed dispatch')
