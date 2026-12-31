import {resolveDimensions,alignMiniMaxFrames} from './workflowBuilder.js';
import fs from 'node:fs';
import path from 'node:path';
import {showInExplorer} from './explorer.js';
import {remapGraphModels} from './customWorkflowStore.js';
const modelField=/^(ckpt_name|unet_name|clip_name\d*|vae_name|lora_name|control_net_name|upscale_model|model_name|clip_vision|style_model_name)$/;
const schemas=new Map();
export function clearSchemaCache(){schemas.clear();}
async function schema(bridge,t){
 const key=bridge.baseUrl+'|'+t;
 if(schemas.get(key)?.until>Date.now())return schemas.get(key).info;
 const r=await fetch(bridge.baseUrl+'/object_info/'+encodeURIComponent(t),{headers:bridge.getRequestHeaders(),signal:AbortSignal.timeout(4000)});
 if(!r.ok)throw Error('读取节点失败');
 const info=(await r.json())[t]||null;
 if(!/^Load(Image|Audio|Video)/.test(t))schemas.set(key,{info,until:Date.now()+30000});
 return info;
}
export async function checkH3Guide(bridge,specs){
 if(bridge.mode!=='local')throw Error('H3 片段续接需要本地 ComfyUI，请切回本地或关闭续接后重新同步');
 if(specs.some(s=>s.kind!=='video'||!s.modelPreset?.startsWith('h3-')||!['ref2va','t2v'].includes(s.mode)||!(s.duration>=1&&s.duration<=14)))
   throw Error('H3 续接需要本地 1–14 秒多图参考或文生视频，请重新同步分镜');
 const required=['MiniMaxH3AddGuide','LoadVideo','GetVideoComponents','ImageFromBatch'];
 if(specs.some(s=>s.nativeAudio!==false))required.push('TrimAudioDuration');
 await Promise.all(required.map(async name=>{
   const def=await schema(bridge,name).catch(()=>null);
   if(!def)throw Error('H3 续接未能读取 '+name+'，请更新本地 ComfyUI 或关闭续接并重新同步');
 }));
}

export async function inspectGraph(graph,bridge,mappings={}){
 const defs=new Map(),errors=[],notes=[],bindings=[],inputs=[],outputs=[],models=[],missingModels=[];
 const types=[...new Set(Object.values(graph).map(n=>n.class_type))];
 if(!bridge.connected||bridge.mode==='cloud')notes.push('未连接本地引擎，只检查工作流结构');
 else for(let i=0;i<types.length;i+=8)await Promise.all(types.slice(i,i+8).map(async t=>{
   try{defs.set(t,await schema(bridge,t))}catch{notes.push(t+' 定义读取失败')}
 }));
 const live=new Set();
 function walk(id){
   if(live.has(id)||!Object.hasOwn(graph,id))return;
   live.add(id);
   for(const v of Object.values(graph[id].inputs||{}))if(Array.isArray(v)&&v.length===2&&Number.isInteger(v[1]))walk(String(v[0]));
 }
 for(const [id,n] of Object.entries(graph)){
   if(defs.get(n.class_type)?.output_node||/^(Save|Preview|VHS_VideoCombine)/.test(n.class_type)){
     walk(id);outputs.push({id,type:n.class_type});
   }
 }
 if(!outputs.length){notes.push('无法识别输出节点，请检查保存节点');Object.keys(graph).forEach(walk)}
 for(const [name,m] of Object.entries(mappings||{}))if(m?.nodeId&&!live.has(String(m.nodeId)))notes.push(name+' 映射 #'+m.nodeId+' 未连接输出');
 for(const id of live){
   const n=graph[id],type=n.class_type,def=defs.get(type),p='#'+id+' '+type;
   if(def===null)errors.push(p+' · 缺少节点');
   for(const k of Object.keys(def?.input?.required||{}))if(!Object.hasOwn(n.inputs||{},k)&&!def.input.required[k]?.[1]?.defaultInput)if(!Object.keys(n.inputs||{}).some(key=>key.startsWith(k+'.'))&&def.input.required[k]?.[1]?.default===undefined)notes.push(p+' · 请核对缺省输入 '+k);
   for(const [k,v] of Object.entries(n.inputs||{})){
     const port=binding(n.class_type,k,v);
     if(port)bindings.push({id,type,key:k,port});
     const rule=def?.input?.required?.[k]||def?.input?.optional?.[k];
     if(Array.isArray(v)&&v.length===2&&Number.isInteger(v[1])){
       const up=graph[v[0]];
       if(!up)errors.push(p+' · '+k+' 未找到上游 #'+v[0]);
       const out=defs.get(up?.class_type)?.output?.[v[1]];
       if(out&&typeof rule?.[0]==='string'&&out!==rule[0]&&!['*','COMBO'].includes(rule[0])&&out!=='*')notes.push(p+' · '+k+' 请核对 '+out+' → '+rule[0]);
       continue;
     }
     if(typeof v!=='string')continue;
     const choices=Array.isArray(rule?.[0])?rule[0]:rule?.[1]?.options;
     const media=/^(image|audio|video|mask)$/.test(k)&&/Load/i.test(type);
     if(media)inputs.push({id,key:k,type,file:v});
     if(modelField.test(k))models.push({id,key:k,type,value:v,options:Array.isArray(choices)?choices.filter(x=>typeof x==='string'):[]});
     if(Array.isArray(choices)&&choices.length&&!choices.includes(v)){
       if(media)notes.push(p+' · 原输入文件不在列表，请连接素材或映射输入');
       else if(modelField.test(k)&&v&&!choices.some(item=>typeof item==='string'&&item.replace(/\\/g,'/')===v.replace(/\\/g,'/'))){
         errors.push(p+' · 模型未匹配 '+v);
         missingModels.push({nodeId:id,nodeType:type,field:k,filename:path.posix.basename(v.replace(/\\/g,'/')),rawRef:v});
       }
       else notes.push(p+' · '+k+' 不在当前选项中');
     }
   }
 }
 return {bindings,errors,notes,inputs,outputs,models,missingModels,live:[...live]};
}
function binding(type,k,v){
 if(typeof v==='string'&&(/^(prompt|text)$/.test(k)||k==='value'&&/^PrimitiveString/.test(type)))return 'text';
 if(/^MiniMaxH3/.test(type)&&k==='length')return 'duration';
 if(/^(MiniMaxH3|Empty.*Latent)/.test(type)&&['width','height'].includes(k))return k;
 if(type==='CreateVideo'&&k==='audio')return 'audio';
}
export function applyPorts(graph,spec){
 const values=spec.workflowControls?.values;
 if(!values||spec.workflowControls.preset!==spec.modelPreset||spec.mode?.startsWith('upscale_'))return;
 for(const [id,n] of Object.entries(graph))for(const [k,v]of Object.entries(n.inputs||{})){
   const value=values[(binding(n.class_type,k,v)?'bind:':'')+JSON.stringify([id,n.class_type,k])];
   if(typeof value!=='string')continue;
   const port=binding(n.class_type,k,v);
   if(port==='text'&&value==='prompt'&&spec.prompt)n.inputs[k]=spec.prompt;
   if(port==='text'&&value==='negative'&&values.$negative)n.inputs[k]=values.$negative;
   if(value==='sync'){
     if(port==='duration'&&spec.duration&&!spec.h3ContextUrl)n.inputs[k]=alignMiniMaxFrames(spec.duration);
     if(port==='width'||port==='height')n.inputs[k]=resolveDimensions(spec.aspect,spec.resolution)[port==='width'?0:1];
     if(port==='audio'&&spec.nativeAudio===false)delete n.inputs[k];
   }
   if(typeof v!=='string')continue;
   if(modelField.test(k)&&value&&!/^[\\/]|:|(?:^|[\\/])\.\.(?:[\\/]|$)|\0/.test(value))n.inputs[k]=value;
   if(/^(image|audio|video|mask)$/.test(k)&&/Load/i.test(n.class_type)){
     const file=value==='audio'?spec.refAudioComfyName:value==='video'?spec.refVideoComfyName:value==='control'?spec.controlImageComfyName:value==='depth'?spec.depthMapComfyName:value==='first'?spec.firstFrameComfyName:value==='last'?spec.lastFrameComfyName:spec.refImageComfyNames?.[Number(value)];
     if(file)n.inputs[k]=file;
     else if(spec.requirePorts)throw Error('#'+id+' '+k+' 缺少指定参考素材，请检查输入映射');
   }
 }
}
export function localStudio(app,q,bridge,store,assets){
 const manualFlag=path.join(assets.dataDir,'manual-engine');
 const previewFlag=path.join(assets.dataDir,'preview-enabled');
 const wrap=fn=>async(req,res)=>{try{res.json(await fn(req))}catch(e){res.status(400).json({error:e.message})}};
 app.get('/api/local/trash',wrap(()=>({
   projects:(assets.db.projectTrash||[]).map(p=>({id:p.projectId,name:p.projectName})),
   assets:(assets.db.assetTrash||[]).map(a=>({id:a.id,name:a.name}))
 })));
 app.post('/api/local/trash',wrap(({body:{kind,id}})=>{
   const old=assets.db;
   const key=kind==='projects'?'projectTrash':'assetTrash';
   const list=old[key]||[],item=list.find(x=>(key==='projectTrash'?x.projectId:x.id)===id);
   if(!item)throw Error('记录已移除');
   const db={...old,[key]:list.filter(x=>x!==item)};
   if(key==='projectTrash'){
     if(assets.listProjects().some(p=>p.id===id))throw Error('项目已存在');
     const duplicate=assets.listProjects().some(p=>p.name===item.projectName);
     db.otherProjects=[{...item,projectName:duplicate?item.projectName+' · 恢复 '+id.slice(-4):item.projectName},...(old.otherProjects||[])];
   }else{
     if(old.assets.some(a=>a.id===id))throw Error('记录已存在');
     db.assets=[item,...old.assets];
     db.deletedSampleUrls=(old.deletedSampleUrls||[]).filter(url=>url!==item.url);
   }
   assets.db=db;try{assets.save()}catch(e){assets.db=old;throw e}
   return {ok:true};
 }));
 let wake;
 function schedule(at){
   clearTimeout(wake);
   if(!at)return;
   const resume=()=>{
     if(!q.paused||q.resumeAt!==at)return;
     try { setPause(false,null); }
     catch {
       // Retry the journal only. Work must stay paused until the new state is durable.
       wake=setTimeout(resume,30000).unref();
       q.broadcastQueue('queue_update');
       return;
     }
     q.broadcastQueue('queue_update');
     q.pump();
   };
   wake=setTimeout(resume,Math.max(0,at-Date.now())).unref();
 }
 function setPause(paused,at){
   const previous={paused:q.paused,resumeAt:q.resumeAt};
   q.paused=paused;
   q.resumeAt=at;
   try { q.saveState(true); }
   catch(error){ Object.assign(q,previous); throw error; }
   schedule(at);
 }
 function reorder(jobs){
   const previous=q.jobs;
   q.jobs=jobs;
   try { q.saveState(true); }
   catch(error){ q.jobs=previous; throw error; }
 }
 if(q.paused&&q.resumeAt)schedule(q.resumeAt);
 app.get('/api/local/queue',wrap(async()=>{
   const current=new Set(q.jobs.map(j=>j.promptId).filter(Boolean));
   const raw=bridge.connected?await bridge.engineQueue().catch(()=>null):null;
   const other=ids=>ids?.filter(id=>!current.has(id)).length;
   return {manualEngine:fs.existsSync(manualFlag),resumeAt:q.resumeAt,enginePreview:fs.existsSync(previewFlag),paused:!!q.paused,externalRunning:other(raw?.running),externalPending:other(raw?.pending)};
 }));
 app.post('/api/local/manual-engine',wrap(({body})=>{
   if(body.enabled===true)fs.writeFileSync(manualFlag,'1');
   else if(body.enabled===false&&fs.existsSync(manualFlag))fs.unlinkSync(manualFlag);
   return {manualEngine:fs.existsSync(manualFlag)};
 }));
 app.post('/api/local/preview-setting',wrap(({body})=>{
   if(body.enabled===true)fs.writeFileSync(previewFlag,'1');
   else if(body.enabled===false&&fs.existsSync(previewFlag))fs.unlinkSync(previewFlag);
   return {enginePreview:fs.existsSync(previewFlag)};
 }));
 app.post('/api/local/queue',wrap(async({body:{action,id,before,qutuImageHost,confirmNewOrder}})=>{
   const job=q.jobs.find(j=>j.id===id);
   if(action==='pause'||action==='resume'){setPause(action==='pause',null)}
   else if(action==='schedule'){
     const at=Number(before);
     if(!Number.isFinite(at)||at<=Date.now()||at>Date.now()+86400000*7)throw Error('请选择未来七天内的时间');
     setPause(true,at);
   }
   else if(action==='group'){
     const slots=q.jobs.filter(j=>j.status==='queued'&&!j.chainId&&!j.promptId&&!j.spec?.dependsOnNodeIds?.length);
     const ranks=new Map(), selected=new Set(slots);
     for(const j of slots)if(!ranks.has(j.spec?.modelPreset))ranks.set(j.spec?.modelPreset,ranks.size);
     const sorted=slots.sort((a,b)=>ranks.get(a.spec?.modelPreset)-ranks.get(b.spec?.modelPreset));
     let i=0;reorder(q.jobs.map(j=>selected.has(j)?sorted[i++]:j));
   }
   else if(action==='retry'){
     const uncertain=job && q.serializeJob(job).uncertainOrder;
     if(!job?.spec||!(job.status==='failed'||job.status==='cancelled'&&(job.qutuTask||job.savedParts||uncertain)))throw Error('该记录没有可重试的参数');
     if(q.runningApiJobs?.has(job.id)||q.activeJob?.id===job.id)throw Error('上次执行尚未退出，请稍后重试');
     if(uncertain && confirmNewOrder!==true)throw Error('上次提交结果未知，请先核对渠道订单，再确认是否重新下单');
     // Keep the old job immutable until the asynchronous lookup and the journal write both succeed.
     const next={...job,spec:{...job.spec}};
     if(job.promptId){
       if(job.endpoint!==bridge.baseUrl)throw Error('请先切回原引擎');
       const state=await bridge.locate(job.promptId);
       if(!q.jobs.includes(job)||job.endpoint!==bridge.baseUrl)throw Error('任务或引擎已更新，请刷新队列');
       if(state==='missing'||state==='error')next.promptId=null;
     }
     if(!job.qutuTask&&q.serializeJob(job)?.needsImageHost){
       if(qutuImageHost!=='tmp0.cc')throw Error('请刷新画布并确认临时图片托管后重试');
       next.spec.qutuImageHost=qutuImageHost;
     }
     Object.assign(next,{uncertain:false,status:'queued',error:null,progress:0,attempts:0,elapsedSec:null,stageAt:null,stopState:null,
       startedAt:null,finishedAt:null,message:job.qutuTask?'等待查询原订单':'等待重试'});
     reorder(q.jobs.map(j=>j===job?next:j));
   }else if(action==='move'){
     const target=before?q.jobs.find(j=>j.id===before):q.jobs.find(j=>j.status==='queued');
     if(job?.status!=='queued'||target?.status!=='queued')throw Error('只能移动等待中的任务');
     if(job!==target){
       const next=q.jobs.filter(j=>j!==job);
       next.splice(next.indexOf(target)+(before&&q.jobs.indexOf(job)<q.jobs.indexOf(target)?1:0),0,job);
       if(job.chainId&&next.some((j,i)=>j.chainId===job.chainId&&j.status==='queued'&&(i-next.indexOf(job))*(j.chainIndex-job.chainIndex)<0))throw Error('不能改变同一串行链内的依赖顺序');
       reorder(next);
     }
   }else throw Error('未知操作');
   if(action==='retry'||q.paused)q.disarm?.();
   q.broadcastQueue('queue_update');q.pump();
   return {jobs:q.list(),paused:q.paused};
 }));
 app.get('/api/local/preview/:node', (req,res)=>{
   res.set('Cache-Control','no-store');
   if(!bridge.preview||!q.activeJob?.promptId||bridge.preview.id!==q.activeJob.promptId||
     q.activeJob.nodeId!==req.params.node||(req.query?.jobId!=null&&req.query.jobId!==q.activeJob.id))return res.status(204).end();
   res.type(bridge.preview.type).send(bridge.preview.data);
 });
 app.get('/api/local/recipe/:id',wrap(req=>{
   if(!/^job-[a-z0-9-]+$/i.test(req.params.id))throw Error('无效记录');
   const filename=path.join(assets.dataDir,'recipes',req.params.id+'.json');
   if(!fs.existsSync(filename))throw Error('未找到生成记录');
   return JSON.parse(fs.readFileSync(filename,'utf8'));
 }));
 app.post('/api/local/reveal',wrap(async req=>{
   const asset=assets.db.assets.find(a=>a.id===req.body.id);
   const file=asset?.url?.startsWith('/media/')&&assets.resolveMediaPath(asset.url);
   if(!file||!fs.existsSync(file)||process.platform!=='win32')throw Error('没有可定位的本地文件');
   await showInExplorer(file,true);
   return {ok:true};
 }));
 app.get('/api/local/health/:id',wrap(async req=>{
   const wf=store.getByIdOrPreset(req.params.id);
   if(!wf)throw Error('工作流不存在');
   const graph=structuredClone(wf.promptGraph);
   const remaps=remapGraphModels(graph,bridge.availableModels);
   const report=await inspectGraph(graph,bridge,wf.mappings);
   if(!wf.mappings?.width||!wf.mappings?.height)report.notes.push('画幅没有完整映射，使用图内尺寸');
   if(wf.kind==='video'&&!wf.mappings?.length)report.notes.push('时长和音轨由工作流控制');
   return {errors:report.errors,notes:report.notes,remaps};
 }));
 app.post('/api/local/models',(_req,_res,next)=>{schemas.clear();next()});
}
