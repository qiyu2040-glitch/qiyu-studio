import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {CustomWorkflowStore} from '../src/customWorkflowStore.js';
import {installWorkflowControls,applyControls,fieldsOf,localFiles} from '../src/workflowControls.js';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'qiyu-controls-'));
const config={comfyDir:root,modelsRoot:path.join(root,'models')};
const store=new CustomWorkflowStore(root);
const file=name=>path.join(root,name);
for(const name of ['models/checkpoints/shared.safetensors','models/loras/only.safetensors','user/default/workflows/example.json']){
 fs.mkdirSync(path.dirname(file(name)),{recursive:true});fs.writeFileSync(file(name),'fixture');
}
const graph={
 1:{class_type:'CheckpointLoaderSimple',inputs:{ckpt_name:'shared.safetensors'}},
 2:{class_type:'KSampler',inputs:{steps:20,cfg:4,sampler_name:'euler',scheduler:'normal',denoise:1}},
 3:{class_type:'LoraLoader',inputs:{lora_name:'only.safetensors',strength_model:1}},
 4:{class_type:'KSampler',inputs:{steps:['5',0],cfg:2}},
 5:{class_type:'PrimitiveInt',inputs:{value:4}}
};
store.workflows=[{id:'a',kind:'image',label:'A',promptGraph:graph,sourceRemotePath:'example.json'},{id:'b',label:'B',kind:'image',promptGraph:{1:graph[1]}}];
store.saveDisk(true);
const compiled=store.buildPrompt('custom:a',{});
applyControls(compiled,{modelPreset:'custom:a',workflowControls:{preset:'custom:a',values:{'["2","KSampler","steps"]':32,'["2","KSampler","cfg"]':5.5,'["5","PrimitiveInt","value"]':9}}});
assert.equal(compiled.prompt[2].inputs.steps,32);
assert.equal(compiled.prompt[2].inputs.cfg,5.5);
assert.deepEqual(compiled.prompt[4].inputs.steps,['5',0]);
assert.equal(compiled.prompt[5].inputs.value,9);
assert.equal(graph[2].inputs.steps,20);
assert.equal(localFiles({1:{inputs:{lora_name:'../checkpoints/shared.safetensors'}}},config).files.length,0);
const app=express();app.use(express.json());
const queue={jobs:[]};
installWorkflowControls(app,store,{mode:'local',availableModels:{}},queue,config);
const server=app.listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
async function post(extra={},route='removal',status=200){
 const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/workflow-'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'custom:a',...extra})});
 const data=await r.json();assert.equal(r.status,status,data.error);return data;
}
try{
 for(const id of ['moss-sft-int8','h3-fl2va-turbo8','custom:a']){
   const data=await post({id},'fields');
   assert(data.fields.some(f=>f.key==='sampler_name'));
 }
 const p=await post();assert.equal(p.files.length,3);assert.equal(p.files.filter(f=>f.shared.includes('B')).length,1);
 const confirm=token=>({token,selected:[1,2],confirm:'DELETE'});
 fs.appendFileSync(file('models/loras/only.safetensors'),'changed');
 await post(confirm(p.token),'removal',400);
 queue.jobs.push({status:'running'});
 await post(confirm((await post()).token),'removal',400);
 queue.jobs=[];
 const next=await post();
 const keep=next.files.find(f=>f.shared.length);
 const request={...confirm(next.token),selected:next.files.flatMap((f,i)=>f.shared.length?[]:[i])};
 const result=await post(request);
 assert.equal(result.deleted.length,2);assert(fs.existsSync(keep.file));
 assert(!fs.existsSync(file('user/default/workflows/example.json')));
 assert(!fs.existsSync(file('models/loras/only.safetensors')));
 assert.equal(new CustomWorkflowStore(root).list().length,1);
 await post(request,'removal',400);
 console.log('PASS workflow parameters, linked inputs, shared models, stale plans, queue guard, deletion');
}finally{server.close()}
