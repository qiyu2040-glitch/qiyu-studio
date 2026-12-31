import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveChainInputs} from '../src/chainInputs.js';
import {buildVideoApiPrompt} from '../src/workflowBuilder.js';
import {h3ContextClip} from '../src/ffmpegService.js';
import {STUDIO_CONFIG} from '../src/config.js';
import {checkH3Guide} from '../src/localStudio.js';
import {SkillManager} from '../src/skillManager.js';
import {directStoryboard} from '../src/storyDirection.js';
import {planStoryRefs,shotInputMode,hardCutPrompt,storyboardInput} from '../../web/src/data/storyRefs.ts';
const shot={duration:6,location:'站台',character:'林夏',recommendedMode:'flf2v',h3Prompt:'[Shot 1] 车门打开\noverall_soundscape: 车笛\nnon_diegetic_music: N/A'};
const refs=planStoryRefs([shot],null,[]).byShot[0];
assert.equal(shotInputMode(shot,shot,refs).continuing,true);
assert.deepEqual(shotInputMode(shot,shot,refs,true),{mode:'ref2va',context:true,continuing:false,frameDriven:false});
for(const prev of [undefined,{...shot,location:'进站口'}])assert.equal(shotInputMode(shot,prev,refs,true).context,false);
for(const patch of [{location:''},{duration:15},{transitionNote:'闪回'},{still:'/still.png'},{character:'空镜'}])
  assert.equal(shotInputMode({...shot,...patch},shot,refs,true).context,false);
assert.equal(shotInputMode({...shot,transitionNote:'闪回'},shot,refs,true).continuing,false);
const multi=hardCutPrompt(shot,true);
assert.match(multi,/\[Shot 2\].*硬切.*\noverall_soundscape/);
for(const v of [{...shot,manualPrompt:true},{...shot,camera:'一镜到底'},{...shot,duration:4},{...shot,h3Prompt:multi}])
  assert.equal(hardCutPrompt(v,true),v.h3Prompt);
assert.equal(storyboardInput({storyLink:'h3_context'},{videoMode:'ref2va',modelPreset:'api:xxx'}),false);
const spec={kind:'video',modelPreset:'h3-ref2va-turbo4',mode:'ref2va',duration:6,h3ContextSourceId:'prev',
chainInputs:[{id:'prev',kind:'video'},{id:'lin',kind:'image',url:'/lin.png'}],dependsOnNodeIds:['prev']};
resolveChainInputs(spec,()=>({kind:'video',url:'/prev.mp4',lastFrameUrl:'/last.png'}));
assert.equal(spec.h3ContextUrl,'/prev.mp4');
assert.deepEqual(spec.refImageUrls,['/lin.png']);
assert.equal(spec.refVideoUrl,undefined);
const params={...spec,prompt:multi,h3ContextComfyName:'clip.mp4',refImageComfyNames:['lin.png']};
for(const duration of [1,6,10,14])for(const nativeAudio of [false,true]){
 const {prompt:g,meta}=buildVideoApiPrompt({...params,duration,nativeAudio});
 assert.equal(meta.durationSec,duration);
 assert.equal((meta.sampledFrames-5)%17,0);
 assert.ok(meta.sampledFrames>=duration*24+22&&meta.sampledFrames<=362);
 assert.equal(g[12].inputs.conditioning[0],'h3_context');
 assert.equal(g.h3_context.class_type,'MiniMaxH3AddGuide');
 assert.equal(g.h3_context.inputs.positive[0],'10');
 assert.equal(g.h3_trim.inputs.batch_index,22);
 assert.equal(g.h3_trim.inputs.length,24*duration);
 assert.equal(g[18].inputs.images[0],'h3_trim');
 assert.ok(g[10].inputs['ref_images.ref_image_0']);
 assert.equal(!!g.h3_audio_trim,nativeAudio);
 if(nativeAudio)assert.equal(g.h3_audio_trim.inputs.start_index,22/24);
 for(const node of Object.values(g))for(const v of Object.values(node.inputs))if(Array.isArray(v))assert.ok(g[v[0]]);
}
assert.throws(()=>buildVideoApiPrompt({...params,duration:15}),/14/);
assert.equal(buildVideoApiPrompt({duration:15}).prompt.h3_context,undefined);
assert.equal(buildVideoApiPrompt({...params,mode:'t2v',modelPreset:'h3-fl2va-turbo8',refImageComfyNames:[]}).prompt[10].class_type,'MiniMaxH3ImageToVideo');
await assert.rejects(checkH3Guide({mode:'cloud'},[spec]),/本地/);
const dir=mkdtempSync(path.join(tmpdir(),'qiyu-guide-'));
const file=path.join(dir,'source.mp4'),out=path.join(dir,'tail.mp4');
const opts={windowsHide:true,encoding:'utf8'};
execFileSync(STUDIO_CONFIG.ffmpegPath,['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=24:d=3','-c:v','libx264',file],opts);
writeFileSync(out,await h3ContextClip(file));
const info=JSON.parse(execFileSync(STUDIO_CONFIG.ffprobePath,['-v','error','-count_frames','-show_streams','-of','json',out],opts));
assert.equal(+info.streams[0].nb_read_frames,22);
assert.equal(info.streams[0].avg_frame_rate,'24/1');
const root=fileURLToPath(new URL('../../skills/',import.meta.url));
const skill=new SkillManager(root).listSkills().find(s=>s.id==='storyboard_cinematic_screenwriter');
assert.ok(skill.targets.includes('storyboard'));
const adapted=directStoryboard(skill,{h3Context:true,h3MultiShot:true,story:'喜剧'});
assert.match(adapted.body,/h3_context/);
assert.match(adapted.body,/\[Shot 2\]/);
assert.ok(adapted.body.length>skill.body.length+650&&adapted.body.length<=3200);
assert.equal(directStoryboard(null),null);
console.log('PASS H3 guide, 22-frame FFmpeg, trim, fallback, prompt, stage skill',adapted.body.length);
const {QueueManager}=await import('../src/queueManager.js');
let sent;
const bridge={mode:'local',availableModels:{},probe:async()=>({connected:true}),
 uploadBufferToComfy:async(buf,ext)=>{assert.ok(buf.length);assert.equal(ext,'.mp4');return 'guide.mp4'},
 uploadFileToComfy:async()=> 'lin.png',
 queueAndWait:async graph=>{sent=graph;return {files:[{itemType:'output',mediaType:'video',fullPath:file,url:'/media/done.mp4',nodeId:'19'}]}}};
const manager=new QueueManager({comfyBridge:bridge,assetStore:{dataDir:dir,mediaDir:dir,
 getMediaApiConfig:()=>({providers:[],concurrency:1}),addAsset:a=>a,resolveMediaPath:url=>url==='/prev.mp4'?file:null},broadcast:()=>{}});
manager.pump=()=>{};
const job={id:'context-test',kind:'video',nodeId:'v2',chainId:'test',title:'test',spec:{...spec,autoFreeVram:false,h3ContextUrl:undefined,
 h3ContextSourceId:'v1',dependsOnNodeIds:['v1'],chainInputs:[{id:'v1',kind:'video'}]}};
manager.jobs.push(job);
manager.chainOutputs.set('test:v1',{kind:'video',url:'/prev.mp4'});
await manager.runComfyJob(job);
assert.equal(job.status,'completed',job.error);
assert.equal(sent.h3_load.inputs.file,'guide.mp4');
assert.equal(sent.h3_trim.inputs.length,144);
console.log('PASS local queue to mocked ComfyUI');
