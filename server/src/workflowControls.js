import {inspectGraph} from './localStudio.js';
import {remapGraphModels} from './customWorkflowStore.js';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {buildImageApiPrompt,buildVideoApiPrompt} from './workflowBuilder.js';

const numeric={
 steps:[1,1000,1],cfg:[0,100,.1],guidance:[0,100,.1],denoise:[0,1,.01],
 strength_model:[-20,20,.05],strength_clip:[-20,20,.05],shift:[0,100,.1],
 shift_video:[0,100,.1],shift_audio:[0,100,.1],start_at_step:[0,1000,1],end_at_step:[0,10000,1],
 seed:[0,Number.MAX_SAFE_INTEGER,1],noise_seed:[0,Number.MAX_SAFE_INTEGER,1],
 eta:[0,10,.05],fps:[1,240,1],frame_rate:[1,240,1],batch_size:[1,64,1],
 width:[16,16384,1],height:[16,16384,1],length:[1,4096,1],max_shift:[0,100,.1],base_shift:[0,100,.1],
 megapixels:[0.1,16,.1],strength:[0,10,.05],start_percent:[0,1,.05],end_percent:[0,1,.05],
 tsr_k:[0.01,10,.01],resolution_level:[0,9,1],refine_steps:[0,8,1]
};
const choices={
 sampler_name:'euler euler_ancestral heun dpm_2 dpmpp_2m dpmpp_2m_sde dpmpp_sde ddim uni_pc lcm res_multistep er_sde'.split(' '),
 scheduler:'normal simple karras exponential sgm_uniform beta ddim_uniform linear_quadratic'.split(' '),
 add_noise:['enable','disable'],return_with_leftover_noise:['enable','disable']
};
export function fieldsOf(graph){
 const fields=[];
 const linked=new Map();
 for(const n of Object.values(graph))for(const [key,v] of Object.entries(n.inputs||{})){
   if(Array.isArray(v)&&Object.hasOwn(numeric,key))linked.set(String(v[0]),key);
 }
 for(const [id,n] of Object.entries(graph)){
   for(const [key,value] of Object.entries(n.inputs||{})){
     if(Array.isArray(value))continue;
     const semantic=key==='value'&&linked.has(id)?linked.get(id):key;
     const range=Object.hasOwn(numeric,semantic)&&typeof value==='number'?[...numeric[semantic]]:null;
     const options=Object.hasOwn(choices,key)&&typeof value==='string'?[...new Set([value,...choices[key]])]:null;
     if(range||options)fields.push({id,type:n.class_type,key,semantic,value,range,options});
   }
 }
 return fields;
}
export function applyControls(compiled,spec){
 const patch=spec.workflowControls?.preset===spec.modelPreset?spec.workflowControls:spec.experimentAxis?{preset:spec.modelPreset,values:{}}:null;
 if(spec.experimentAxis&&spec.mode?.startsWith('upscale_'))throw Error('超分工作流不支持参数矩阵')
 if(!patch || patch.preset!==spec.modelPreset || spec.mode?.startsWith('upscale_'))return;
 let steps=false;
 for(const field of fieldsOf(compiled.prompt)){
   const {id,type,key,range}=field;
   const value=patch.values?.[JSON.stringify([id,type,key])];
   if(value===undefined)continue;
   if(range ? !Number.isFinite(value)||value<range[0]||value>range[1]||(range[2]===1&&!Number.isSafeInteger(value))
     : typeof value!=='string'|| !/^[\w .()+/-]{1,100}$/.test(value))throw Error('无效的工作流参数 '+key);
   compiled.prompt[id].inputs[key]=value;
   if(key==='steps'&&!steps){compiled.meta.steps=value;steps=true}
   if(['width','height','fps','scheduler'].includes(key))compiled.meta[key]=value;
 }
 // Validate the resolved graph so two trials never silently render the same controls.
 const axis=spec.experimentAxis
 if(!axis)return
 const fields=fieldsOf(compiled.prompt)
 const set=(keys,value,required,mode='all')=>{
  const matched=fields.filter(x=>keys.includes(x.semantic))
  if(!matched.length){if(required)throw Error('工作流没有可对比的 '+keys.join('/')+' 字段');return []}
  const primary=matched[0]
  if(!Number.isFinite(value)||(primary.range[2]===1&&!Number.isSafeInteger(value))||value<primary.range[0]||value>primary.range[1])throw Error('对比参数超出范围 '+primary.semantic)
  const primaryOrig=Number(primary.value)
  const touched=[]
  for(let i=0;i<matched.length;i++){
    const f=matched[i]
    let targetVal=value
    if(mode==='steps'&&i>0&&Number.isFinite(primaryOrig)&&primaryOrig>0&&Number(f.value)!==primaryOrig){
      // Scale secondary refiner/stage-2 samplers proportionally instead of bloating their step count
      targetVal=Math.round(Number(f.value)*(value/primaryOrig))
    }
    targetVal=Math.max(f.range[0],Math.min(f.range[1],targetVal))
    if(f.range[2]===1)targetVal=Math.round(targetVal)
    compiled.prompt[f.id].inputs[f.key]=targetVal
    touched.push({id:f.id,type:f.type,key:f.key,value:targetVal})
  }
  return touched
 }
 const matrixTargets=[]
 matrixTargets.push(...set(['seed','noise_seed'],spec.seed,axis==='种子'))
 if(axis==='步数 × CFG'){
  matrixTargets.push(...set(['steps'],spec.steps,true,'steps'))
  matrixTargets.push(...set(['cfg','guidance'],spec.cfg,true,'all'))
  compiled.meta.steps=spec.steps
 }
 if(matrixTargets.length)compiled.meta.matrixTargets=matrixTargets
 if(axis==='LoRA'){
  const loaders=Object.values(compiled.prompt).filter(n=>/^LoraLoader(ModelOnly)?$/.test(n.class_type)&&typeof n.inputs.lora_name==='string')
  const name=String(spec.loraName||'').trim()
  if(!name||!Number.isFinite(spec.loraStrength)||Math.abs(spec.loraStrength)>20)throw Error('请检查 LoRA 参数')
  const loader=loaders.find(n=>n.inputs.lora_name===name)||(spec.modelPreset.startsWith('custom:')&&loaders.length===1?loaders[0]:null)
  if(loader){
    loader.inputs.lora_name=name
    loader.inputs.strength_model=spec.loraStrength
    if('strength_clip' in loader.inputs)loader.inputs.strength_clip=spec.loraStrength
  }else if(!spec.modelPreset.startsWith('custom:')){
    const consumers=Object.values(compiled.prompt).filter(n=>Array.isArray(n.inputs?.model)&&/Sampler|Guider/.test(n.class_type))
    if(!consumers.length)throw Error('找不到可接入的采样模型')
    const id=String(Math.max(0,...Object.keys(compiled.prompt).map(x=>Number(x)||0))+1)
    const model=consumers[0].inputs.model
    compiled.prompt[id]={class_type:'LoraLoaderModelOnly',inputs:{model,lora_name:name,strength_model:spec.loraStrength}}
    for(const n of consumers)if(JSON.stringify(n.inputs.model)===JSON.stringify(model))n.inputs.model=[id,0]
  }else throw Error('请在自定义工作流中指定唯一 LoRA 加载器')
 }
}

const imagePresets=['moss-sft-int8','moss-sft-bf16','moss-sft-bf16-hq','h3-image-int8','qwen-image','z-image','anima'];
const presets=[...imagePresets,'h3-fl2va-turbo8','h3-cinema-pro','h3-fl2va-quality20','h3-singularity','h3-singularity-pika','h3-ref2va-turbo4','h3-fl2va-turbo4','h3-hybrid'];
function builtin(id,spec,available){
 if(!presets.includes(id))throw Error('未知工作流');
 const image=imagePresets.includes(id);
 const params={...spec,modelPreset:id,prompt:spec.prompt||'preview',refImageComfyNames:(spec.refImageUrls||[]).map((_,i)=>'preview'+i+'.png'),mode:spec.mode?.startsWith('upscale_')?undefined:spec.mode};
 return (image?buildImageApiPrompt:buildVideoApiPrompt)(params,available);
}
const folders={ckpt_name:['checkpoints'],unet_name:['diffusion_models','unet'],diffusion_model:['diffusion_models','unet'],clip_name:['text_encoders','clip'],text_encoder:['text_encoders','clip'],vae_name:['vae'],video_vae:['vae'],lora_name:['loras'],control_net_name:['controlnet'],upscale_model:['upscale_models'],model_name:['upscale_models','diffusion_models','geometry_estimation'],dit:['diffusion_models'],model:['diffusion_models'],clip_vision:['clip_vision'],style_model_name:['style_models']};
export function safeFile(root,relative){
 if(!root || !fs.existsSync(root))return;
 const parts=relative.replaceAll('\\','/').split('/');
 if(parts.some(p=>!p||p==='.'||p==='..'||/[:*?"<>|\x00-\x1f]|[. ]$/.test(p)))return;
 let file=fs.realpathSync(root);
 for(const part of parts){
   file=path.join(file,part);
   if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink())return;
 }
 if(fs.statSync(file).isFile())return file;
}
export function localFiles(graph,config,source){
 const files=new Set(),unresolved=new Set();
 for(const n of Object.values(graph)){
   for(const [key,val] of Object.entries(n.inputs||{})){
     if(typeof val!=='string'||!/\.(safetensors|gguf|ckpt|pt|pth|bin|onnx)$/i.test(val))continue;
     const name=key.replace(/^clip_name\d+$/,'clip_name');
     const dirs=Object.hasOwn(folders,name)?folders[name]:[];
     const roots=[config.modelsRoot,config.comfyDir&&path.join(config.comfyDir,'models')].filter(Boolean);
     const matches=[...new Set(roots.flatMap(root=>dirs.map(dir=>safeFile(root,dir+'/'+val))).filter(Boolean))];
     if(matches.length===1)files.add(matches[0]);else unresolved.add(val);
   }
 }
 if(source&&/\.json$/i.test(source)){
   const file=config.comfyDir&&safeFile(config.comfyDir,'user/default/workflows/'+source.replace(/^workflows[\\/]/i,''));
   if(file)files.add(file);else unresolved.add(source);
 }
 return {files:[...files],unresolved:[...unresolved]};
}
export function installWorkflowControls(app,store,bridge,queue,config){
 const thumbnails=new Map();
 app.get('/api/local/thumb/:id',(req,res)=>{
   const file=thumbnails.get(req.params.id);
   const resolved=file&&safeFile(config.modelsRoot,file);
   if(!resolved)return res.sendStatus(404);
   res.sendFile(resolved);
 });
 app.post('/api/local/models',async(req,res)=>{
   try{
     if(!bridge.connected||bridge.mode==='cloud')throw Error('请先连接本地 ComfyUI');
     await bridge.refreshObjectInfo();
     const users=new Map();
     for(const id of [...presets,...store.list().map(w=>w.presetId)]){
       const wf=custom(id);
       const graph=wf?structuredClone(wf.promptGraph):builtin(id,{},bridge.availableModels).prompt;
       if(wf)remapGraphModels(graph,bridge.availableModels);
       for(const file of localFiles(graph,config).files){
         if(!users.has(file))users.set(file,[]);
         users.get(file).push(wf?.label||id);
       }
     }
     const folders={checkpoints:['checkpoints'],unets:['diffusion_models','unet'],ggufUnets:['diffusion_models','unet'],vaes:['vae'],clips:['text_encoders','clip'],loras:['loras'],latentUpscalers:['latent_upscale_models'],modelPatches:['model_patches']};
     const models=[];
     thumbnails.clear();
     for(const [category,dirs]of Object.entries(folders)){
       for(const name of new Set(bridge.availableModels[category]||[])){
         const item={category,name,users:[]};
         for(const dir of dirs){
           const relative=dir+'/'+name;
           const file=safeFile(config.modelsRoot,relative);
           if(!file)continue;
           item.size=fs.statSync(file).size;
           item.users=users.get(file)||[];
           for(const ext of ['.preview.png','.png','.jpg','.webp']){
             const img=relative.slice(0,-path.extname(name).length)+ext;
             if(!safeFile(config.modelsRoot,img))continue;
             const token=createHash('sha256').update(img).digest('hex');
             thumbnails.set(token,img);
             item.thumb='/api/local/thumb/'+token;
             break;
           }
           break;
         }
         models.push(item);
       }
     }
     res.json(models);
   }catch(e){res.status(400).json({error:e.message})}
 });
 const plans=new Map();
 const custom=id=>id.startsWith('custom:')?store.getByIdOrPreset(id):null;
 app.post('/api/workflow-fields',async(req,res)=>{
   try{
     const {id,spec={}}=req.body;
     const wf=custom(id);
     const compiled=wf?store.buildPrompt(id,spec,bridge.availableModels):builtin(id,spec,bridge.availableModels);
     applyControls(compiled,{...spec,modelPreset:id});
     const report=await inspectGraph(compiled.prompt,bridge,wf?.mappings);
     const fields=fieldsOf(compiled.prompt).filter(f=>report.live.includes(f.id));
     const types=[...new Set(fields.map(f=>f.type))].slice(0,24);
     if(bridge.connected)await Promise.all(types.map(async type=>{
       try{
         const r=await fetch(bridge.baseUrl+'/object_info/'+encodeURIComponent(type),{headers:bridge.getRequestHeaders(),signal:AbortSignal.timeout(2200)});
         if(!r.ok)return;
         const input=(await r.json())[type]?.input;
         for(const f of fields.filter(f=>f.type===type)){
           const def=input?.required?.[f.key]||input?.optional?.[f.key];
           const list=Array.isArray(def?.[0])?def[0]:def?.[1]?.options;
           if(f.options&&Array.isArray(list)&&list.length)f.options=[...new Set([f.value,...list.filter(v=>typeof v==='string')])];
           if(f.range&&def?.[1]){
             const {min,max,step}=def[1];
             if(Number.isFinite(min))f.range[0]=Math.max(min,f.range[0]);
             if(Number.isFinite(max))f.range[1]=Math.min(max,f.range[1]);
             if(step>0)f.range[2]=step;
           }
         }
       }catch{}
     }));
     res.json({report,fields,manual:Object.values(compiled.prompt).some(n=>n.class_type==='ManualSigmas')});
   }catch(e){res.status(400).json({error:e.message})}
 });
 function plan(id){
   if(bridge.mode==='cloud')throw Error('请切换到本地 ComfyUI 再管理本地文件');
   const wf=custom(id);
   if(!wf&&!presets.includes(id))throw Error('工作流已不存在');
   const catalog=[...presets,...store.list().map(w=>w.presetId)];
   const refs=new Map(),matched=new Set();
   let target;
   for(const other of catalog){
     const w=custom(other);
     const graph=w?structuredClone(w.promptGraph):builtin(other,{},bridge.availableModels).prompt;
     const remaps=w?remapGraphModels(graph,bridge.availableModels):[];
     const found=localFiles(graph,config,w?.sourceRemotePath);
     if(other===id){
       target=found;
       for(const r of remaps){
         const files=localFiles({node:{inputs:{[r.field]:r.to}}},config).files;
         for(const file of files)matched.add(file);
       }
     }
     for(const file of found.files){
       if(!refs.has(file))refs.set(file,[]);
       if(id!==other)refs.get(file).push(w?.label||other);
     }
   }
   const root=config.comfyDir&&path.join(config.comfyDir,'user/default/workflows');
   if(root&&fs.existsSync(root)){
     function scan(dir){
       for(const item of fs.readdirSync(dir,{withFileTypes:true})){
         if(item.isSymbolicLink())continue;
         const full=path.join(dir,item.name);
         if(item.isDirectory()){scan(full);continue}
         if(!item.isFile()||!/[.]json$/i.test(item.name)||target.files.includes(full))continue;
         const size=fs.statSync(full).size;
         const text=size<32000000?fs.readFileSync(full,'utf8').toLowerCase():null;
         for(const file of target.files)if(!file.endsWith('.json')&&(!text||text.includes(path.basename(file).toLowerCase())))refs.get(file).push('本地文件 · '+path.relative(root,full));
       }
     }
     scan(root);
   }
   const files=target.files.map(file=>{
     const stat=fs.statSync(file);
     return {file,size:stat.size,mtime:stat.mtimeMs,ino:stat.ino,matched:matched.has(file),shared:refs.get(file)};
   });
   const hash=createHash('sha256').update(JSON.stringify([id,files,wf?.promptGraph])).digest('hex');
   return {files,unresolved:target.unresolved,hash};
 }
 app.post('/api/workflow-removal',async(req,res)=>{
   try{
     const {id,token,selected}=req.body;
     if(!['127.0.0.1','localhost','[::1]'].includes(req.hostname)||req.headers.origin && new URL(req.headers.origin).host!==req.headers.host)throw Error('仅支持本机同源操作');
     if(!req.is('application/json'))throw Error('请求格式错误');
     const now=Date.now();
     for(const [k,v] of plans)if(v.until<now)plans.delete(k);
     const current=plan(id);
     if(!token){
       const ticket=randomUUID();
       plans.set(ticket,{until:now+120000,id,hash:current.hash});
       return res.json({files:current.files,unresolved:current.unresolved,token:ticket});
     }
     const old=plans.get(token);plans.delete(token);
     if(old?.id!==id||old?.hash!==current.hash||req.body.confirm!=='DELETE')throw Error('清单已变化或过期，请重新检查');
     if(selected?.length&&bridge.connected&&bridge.mode!=='cloud'){
       const engine=await bridge.engineQueue();
       if(engine.running.length||engine.pending.length)throw Error('ComfyUI 中仍有任务，请等待引擎空闲');
     }
     if(queue.activeJob?.status==='running'||queue.jobs.some(j=>['running','queued','paused_recovery'].includes(j.status)))throw Error('生成队列仍有任务，请先完成或移除任务');
     if(!Array.isArray(selected)||!selected.every(i=>Number.isInteger(i)&&current.files[i]))throw Error('文件选择无效');
     const targets=current.files.filter((_,i)=>selected.includes(i));
     const deleted=[];
     for(const {file} of targets){
       try{fs.unlinkSync(file);deleted.push(file)}
       catch{throw Error('已删除 '+deleted.length+' 个文件，无法删除 '+file+'，请检查文件占用并重新查看清单')}
     }
     if(custom(id))store.remove(id,true);
     res.json({deleted,workflows:store.list()});
   }catch(e){res.status(400).json({error:e.message})}
 });
}
