import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
const root=process.argv[2]?path.resolve(process.argv[2]):path.dirname(fileURLToPath(import.meta.url));
const require=createRequire(path.join(root,'package.json'));
const source=buildSync({stdin:{contents:
  "export * from './src/store/studioStore'; export {api} from './src/services/api'; export {renderStats,stagePercent} from './src/components/RenderDetails'; export {estimate} from './src/queueEstimate'",
  resolveDir:root},platform:'node',bundle:true,write:false,format:'cjs',jsx:'automatic',packages:'external'}).outputFiles[0].text;
const box={exports:{}};
global.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
global.window={location:{protocol:'http:',host:'isolated.invalid'},confirm:()=>true,addEventListener:()=>{},
  clearInterval:()=>{},setInterval:()=>1,setTimeout:()=>1};
global.document={addEventListener:()=>{},hidden:false};
global.fetch=async url=>{assert.equal(url,'/api/canvas-bin');return Response.json({entries:[]})};
let ws;
global.WebSocket=class {static OPEN=1;static CONNECTING=0;readyState=1;constructor(){ws=this}};
new Function('module','exports','require',source)(box,box.exports,require);
const {useStudioStore:s,beginSubmission,api,stagePercent,renderStats,estimate}=box.exports;
const st=s.getState, scope={projectId:'project',canvasId:'a'}, now=Date.now();
const a={...scope,id:'ja',nodeId:'same',kind:'image',status:'running',engineType:'comfy',progress:0,createdAt:new Date(now-60000).toISOString(),startedAt:new Date(now-60000).toISOString(),promptId:'pa'};
const b={...a,id:'jb',canvasId:'b',promptId:'pb'}, outsider={...a,id:'jx',projectId:'other'};
const page=(id,job)=>({id,name:id,nodes:[{id:'same',kind:'image',status:'running',title:id,activeJobId:job.id,progress:0}],edges:[],groups:[],panX:0,panY:0,zoom:1});
const project=()=>({projectName:'audit',projectId:'project',saveRevision:'revision-1',canvases:[page('a',a),page('b',b)],activeCanvasId:'a'});
const toasts=[];
const failed=[];
const defaults={};
for(const key of Object.keys(api)) defaults[key]=async()=>({});
Object.assign(defaults,{getProject:async()=>({project:project()}),getQueue:async()=>({jobs:[a,b,outsider]})});
Object.assign(api,defaults);
s.setState({pushToast:msg=>toasts.push(msg)});
await st().bootstrap(true);
const emit=(msg)=>ws.onmessage({data:JSON.stringify(msg)});
const hold=()=>{let release;const wait=new Promise(r=>release=r);return {wait,release}};
let passed=0;
async function check(name,fn){
  try { Object.assign(api,defaults);await st().bootstrap(true);toasts.length=0;await fn();console.log('PASS',name);passed++ }
  catch(e){failed.push(name);console.error('FAIL',name,e.message)}
}
await check('stop only active job in matching canvas, preserve next output and other canvas',async()=>{
  let payload;
  api.interruptComfy=async body=>{payload=body;return {ok:true,jobs:[{...a,status:'cancelled',stopState:'draining'},b,outsider]}};
  api.getQueue=async()=>({jobs:[{...a,status:'cancelled',stopState:'draining'},b,outsider]});
  await st().forceStopJobs({nodeId:'same'});
  assert.deepEqual(payload,{jobId:'ja'});assert.equal(st().nodes[0].status,'idle');
  assert.equal(st().canvases[1].nodes[0].activeJobId,'jb');
  assert.match(toasts.join(''),/等待|确认|仍在/);
});
await check('no stop without a scoped job id while submit pending',async()=>{
  let interrupted=0;
  api.interruptComfy=async()=>{interrupted++;return {ok:true,jobs:[]}};
  const finish=beginSubmission(scope,['same']);
  st().updateNode('same',{status:'queued',activeJobId:null});
  try {await st().forceStopJobs({nodeId:'same'});assert.equal(interrupted,0)}
  finally {finish([], 'fixture reset')}
});
await check('delayed cancellation cannot reset newer job or another canvas',async()=>{
  const {wait,release}=hold();
  api.interruptComfy=async()=>wait;
  const pending=st().forceStopJobs({jobId:a.id});
  const replacement={...b,id:'replacement'};
  st().switchCanvas('b');
  st().updateNode('same',{activeJobId:'replacement'});
  emit({type:'queue_update',jobs:[{...a,status:'cancelled'},replacement]});
  api.getQueue=async()=>({jobs:[{...a,status:'cancelled'},replacement]});
  release({ok:true,jobs:[{...a,status:'cancelled'},b]});
  await pending;
  assert.equal(st().nodes[0].activeJobId,'replacement');
  assert.equal(st().queueJobs[1].id,'replacement');
});
await check('cancelled notification never asserts remote termination',async()=>{
  const remote={...a,status:'cancelled',engineType:'external_api',resumeOnly:true,message:'已停止本地等待，云端可能仍在运行，可继续查询原订单'};
  emit({type:'job_cancelled',jobs:[remote],job:remote});
  assert.match(toasts.join(''),/云端可能仍在运行/);
});
await check('terminal status cannot regress when an older queue poll finishes late',async()=>{
  const {wait,release}=hold();
  api.getQueue=async()=>wait;
  const pending=st().refreshQueue();
  const done={...a,status:'completed',result:{url:'/media/result.png'},progress:100};
  emit({type:'job_completed',job:done,jobs:[done,b]});
  release({jobs:[a,b]});await pending;
  assert.equal(st().queueJobs[0].status,'completed');
  assert.equal(st().nodes[0].mediaUrl,'/media/result.png');
});
await check('actual 1/32; stale legacy event cannot overwrite modern live phase',async()=>{
  const live={...a,progress:100/32,message:'采样 1/32 步',live:{phase:'sample',step:1,total:32,updatedAt:now,startedAt:now-2100,firstMs:2100}};
  emit({type:'queue_update',jobs:[live,b],activeJob:live});
  emit({type:'comfy_progress',value:1,max:32,percent:43,promptId:'pa'});
  assert.equal(stagePercent(st().nodes[0].progress,false,'sample'),'采样 3.1%');
  emit({type:'comfy_executing',percent:60,label:'BlockSparse',promptId:'pa'});
  assert.equal(st().nodes[0].statusMessage,'采样 1/32 步');
  assert.equal(st().canvases[1].nodes[0].progress,0);
});
await check('legacy progress derives fraction from observed steps, never a synthetic range',async()=>{
  emit({type:'comfy_progress',value:1,max:32,percent:43,promptId:'pa'});
  assert.equal(st().nodes[0].progress,100/32);
  emit({type:'comfy_progress',value:1,max:0,percent:85,promptId:'pa'});
  assert.equal(st().nodes[0].progress,100/32);
});
await check('zero and queued reset are real, not inherited percentages',async()=>{
  st().updateNode('same',{progress:95});
  emit({type:'queue_update',jobs:[a,b]});
  assert.equal(st().nodes[0].progress,0);
  emit({type:'queue_update',jobs:[{...a,progress:70,indeterminate:true},b]});
  emit({type:'queue_update',jobs:[{...a,status:'queued',progress:0},b]});
  assert.equal(st().nodes[0].progress,0);
  assert.ok(!st().nodes[0].indeterminate);
});
await check('real ETA needs two intervals and expires on stalled sampling',async()=>{
  const live={phase:'sample',step:3,total:32,updatedAt:now,averageMs:2000,stepMs:2000,samples:2};
  assert.match(renderStats({...a,live},now).eta,/58秒/);
  assert.equal(renderStats({...a,live:{...live,samples:1}},now).eta,'');
  assert.equal(renderStats({...a,live},now+90000).eta,'');
  assert.match(renderStats({...a,live},now+90000).warning,/未收到/);
  assert.match(estimate([{...a,live,progress:50}],now),/待估/);
});
await check('an absent job does not stay running forever or silently resubmit',async()=>{
  let submits=0;
  api.generate=async()=>{submits++;return {}};
  api.getQueue=async()=>({jobs:[]});
  const clock=Date.now;
  try {
    await st().refreshQueue();
    Date.now=()=>now+11000;await st().refreshQueue();
    assert.notEqual(st().nodes[0].status,'running');assert.equal(submits,0);
    assert.match(st().nodes[0].statusMessage,/队列|核对/);
  } finally {Date.now=clock}
});
await check('failed queue read keeps the current job',async()=>{
  api.getQueue=async()=>{throw Error('offline')};
  await st().refreshQueue();assert.equal(st().nodes[0].activeJobId,'ja');
});
await check('refresh error retains cached library and workflow metadata',async()=>{
  s.setState({assets:[{id:'asset'}],customWorkflows:[{id:'wf'}]});
  api.getAssets=api.getCustomWorkflows=async()=>{throw Error('offline')};
  await st().refreshAssets();await st().refreshCustomWorkflows();
  assert.equal(st().assets[0]?.id,'asset');assert.equal(st().customWorkflows[0]?.id,'wf');
});
await check('reload races do not erase unsaved edits',async()=>{
  const {wait,release}=hold();api.getProject=async()=>wait;
  const pending=st().bootstrap(true);
  st().updateNode('same',{prompt:'new'});
  release({project:project()});await pending.catch(()=>{});
  assert.equal(st().nodes[0].prompt,'new');assert.equal(st().saveStatus,'unsaved');
});
await check('project switching requires successful save and uses returned revision',async()=>{
  const saved=box.exports.requireSavedProject;
  assert.equal(typeof saved,'function');
  st().setProjectName('new name');
  api.saveProject=async()=>{throw Error('磁盘空间不足')};
  await assert.rejects(saved(),/未保存/);assert.equal(st().saveStatus,'unsaved');
  api.saveProject=async()=>({project:{saveRevision:'revision-2'}});
  assert.equal((await saved()).saveRevision,'revision-2');
});
await check('saving during edits stays dirty, revision conflict preserves changes',async()=>{
  const {wait,release}=hold();
  api.saveProject=async()=>wait;const pending=st().saveToServer(true);
  st().setProjectName('in flight');release({project:{saveRevision:'r2'}});
  assert.equal(await pending,false);assert.equal(st().saveStatus,'unsaved');
  api.saveProject=async()=>{throw Error('其他窗口保存')};
  assert.equal(await st().saveToServer(true),false);
  assert.equal(st().projectName,'in flight');
});
await check('switching canvas clears node-specific transient dialogs',async()=>{
  s.setState({expandedPanelNodeId:'same',assetModalOpen:true,assetModalCallbackNodeId:'same',
    agentAttachedNodeIds:['same'],editorTransfer:{target:'same',ids:['same']},groupNameEdit:{id:'same',fresh:false}});
  st().switchCanvas('b');assert.equal(st().expandedPanelNodeId,null);
  assert.equal(st().assetModalOpen,false);assert.equal(st().assetModalCallbackNodeId,null);
  assert.deepEqual(st().agentAttachedNodeIds,[]);assert.ok(!st().editorTransfer);assert.ok(!st().groupNameEdit);
});
await check('chain preflight cannot submit twice or queue a deleted node',async()=>{
  const item={id:'render',kind:'image',modelPreset:'z-image',title:'test',prompt:'ok',x:0,y:0,status:'idle'};
  s.setState({nodes:[item],edges:[]});
  let submits=0;const {wait,release}=hold();
  s.setState({ensureComfyConnected:async()=>wait});
  api.generateChain=async()=>{submits++;return {jobs:[{...a,id:'accepted',nodeId:item.id}],count:1}};
  const pending=st().runSelectedChain([item.id]);s.setState({nodes:[]});release(true);await pending;
  assert.equal(submits,0);
});
await check('an accepted job is retained when the submit HTTP reply is lost',async()=>{
  const item={id:'render',kind:'image',title:'test',status:'queued'};
  s.setState({nodes:[item],edges:[]});const finish=beginSubmission(scope,[item.id]);
  const accepted={...a,id:'accepted',nodeId:item.id};
  emit({type:'queue_update',jobs:[accepted],activeJob:accepted});
  finish([],'connection lost');
  assert.equal(st().nodes[0].activeJobId,'accepted');assert.equal(st().nodes[0].status,'running');
});
console.log('summary',JSON.stringify({passed,failed}));
if(failed.length)process.exitCode=1;
