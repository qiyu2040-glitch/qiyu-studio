import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {QueueManager} from '../src/queueManager.js';
import {ComfyBridge} from '../src/comfyBridge.js';
import {inspectGraph,applyPorts} from '../src/localStudio.js';
const sent=[],orig=global.fetch;
try{
 global.fetch=async(url,init)=>{
   if(init.body)sent.push(JSON.parse(init.body));
   return Response.json({queue_running:[[0,'ours']],queue_pending:[[1,'other']]});
 };
 const b={baseUrl:'mock',getRequestHeaders:()=>({}),promptListeners:new Map(),engineQueue:ComfyBridge.prototype.engineQueue};
 await ComfyBridge.prototype.interrupt.call(b,'ours','mock');
 assert.deepEqual(sent,[{delete:['ours']},{prompt_id:'ours'}]);
}finally{global.fetch=orig}
const graph={1:{class_type:'PrimitiveStringMultiline',inputs:{value:'old'}},2:{class_type:'SaveVideo',inputs:{video:['1',0]}},3:{class_type:'LoadImage',inputs:{image:'unused'}}};
const report=await inspectGraph(graph,{connected:false},{tail:{nodeId:3}});
assert.equal(report.inputs.length,0);
assert.equal(report.bindings[0].id,'1');
assert(report.notes.some(n=>n.includes('tail')));
const spec={nodeId:'one',kind:'image',modelPreset:'custom:test',prompt:'new',autoFreeVram:false,workflowControls:{preset:'custom:test',values:{$output:'2','bind:["1","PrimitiveStringMultiline","value"]':'prompt'}}};
applyPorts(graph,spec);
assert.equal(graph[1].inputs.value,'new');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'qiyu-check-'));
const assets=[],calls=[];
const opts={assetStore:{dataDir,addAsset:a=>assets.push(a)},customWorkflowStore:{buildPrompt:()=>({prompt:graph,meta:{}})},broadcast:()=>{},comfyBridge:{mode:'cloud',baseUrl:'mock',probe:async()=>({connected:true}),locate:async()=> 'done',queueAndWait:async(g,{resumeId,onPromptId})=>{
 calls.push(resumeId);
 onPromptId('ours');
 return {files:['1','2'].map(nodeId=>({nodeId,mediaType:'image',url:'/media/'+nodeId,itemType:'output'}))};
}}};
// pump() schedules the render and returns immediately. Check the result after the job settles.
async function waitForCompletion(queue) {
  for (let i=0; i<200 && queue.running; i++) await new Promise(r=>setTimeout(r,10));
  assert.equal(queue.jobs[0].status,'completed',queue.jobs[0].message);
}
let q=new QueueManager(opts);
q.paused=true;
q.enqueue(spec);
assert.equal(calls.length,0);
q.paused=false;
q.pump();
await waitForCompletion(q);
assert.equal(q.jobs[0].result.url,'/media/2');
assert.equal(assets.length,2);
q.jobs[0].status='running';q.saveState();
q=new QueueManager(opts);
q.resumeRecovered();
await waitForCompletion(q);
assert.deepEqual(calls,[null,'ours']);
console.log('PASS targeted interrupt, reachable bindings, pause, multi-output, resume by ID');
