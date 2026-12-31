import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import {createReadStream} from 'node:fs';
import { randomUUID,createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { STUDIO_CONFIG } from './config.js';

const run = promisify(execFile);
const { ffmpegPath, ffprobePath } = STUDIO_CONFIG;
const base = ['-nostdin','-hide_banner','-v','error','-y'];
const overlap = 3;
const oom = /out of memory|cuda.*alloc|allocation on device|alloc_failed|显存不足|内存不足|not enough memory/i;

async function videoInfo(file, signal) {
  const {stdout} = await run(ffprobePath, ['-v','error','-show_entries',
    'stream=codec_type,width,height,codec_name,time_base,duration_ts,start_time,avg_frame_rate:stream_side_data=rotation',
    '-of','json',file],{windowsHide:true,signal});
  const streams = JSON.parse(stdout).streams;
  const v = streams.find(s=>s.codec_type==='video');
  if (!v?.width || !v.height) throw Error('源文件没有视频轨，请连接完整视频');
  if (Math.abs(v.side_data_list?.find(s=>s.rotation)?.rotation || 0)%180===90)
    [v.width,v.height]=[v.height,v.width];
  return {...v,audio:streams.filter(s=>s.codec_type==='audio')};
}

async function timeline(file, signal) {
  const info = await videoInfo(file, signal);
  const {stdout} = await run(ffprobePath, ['-v','error','-select_streams','v:0',
    '-show_entries','frame=best_effort_timestamp,duration,pkt_duration','-of','json',file],
    {windowsHide:true,signal,maxBuffer:64*1024*1024});
  const {frames}=JSON.parse(stdout);
  const [unit,rate]=info.time_base.split('/').map(Number);
  const first=frames[0]?.best_effort_timestamp;
  const pts=frames.map(f=>(f.best_effort_timestamp-first)*unit);
  if (!pts.length || !rate || pts.some((p,i)=>!Number.isSafeInteger(p)||(i&&p<=pts[i-1])))
    throw Error('视频时间戳异常，无法保证超分后音画同步');
  const last=frames.at(-1);
  const tail=(Number(info.duration_ts)*unit-pts.at(-1))>0 ? Number(info.duration_ts)*unit-pts.at(-1)
    : Number(last.duration || last.pkt_duration)*unit || pts.at(-1)-pts.at(-2) || Math.round(rate/24);
  return {...info,rate,pts,tail,seconds:(pts.at(-1)+tail)/rate};
}

// Compress runs of equal frame intervals. VFR uses a balanced lookup, never a
// rounded average rate. The last sample duration comes from the raw input clock.
function clockExpression(pts) {
  const runs=[];
  for(let i=0;i<pts.length;){
    const step=(pts[i+1]??pts[i])-pts[i];
    runs.push({i,expr:pts[i]+'+(N-'+i+')*'+step});
    i++;
    while(i<pts.length && pts[i]-pts[i-1]===step)i++;
  }
  function tree(a,b){
    if(b-a===1)return runs[a].expr;
    const mid=(a+b)>>1;
    return 'if(lt(N,'+runs[mid].i+'),'+tree(a,mid)+','+tree(mid,b)+')';
  }
  return tree(0,runs.length);
}

function launch(args,signal,input){
  signal?.throwIfAborted();
  const proc=spawn(ffmpegPath,[...base,...args],{windowsHide:true,signal,
    stdio:input?['pipe','ignore','pipe']:['ignore','pipe','pipe']});
  let err='';
  proc.stderr.on('data',b=>{err=(err+b).slice(-900)});
  const done=new Promise(resolve=>{
    proc.once('error',resolve);
    proc.once('close',code=>resolve(code===0?null:Error(err||'FFmpeg 处理失败')));
  });
  return {proc,done};
}

async function encode(args,source,signal){
  const {proc,done}=launch(args,signal,true);
  let failure;
  try {await pipeline(source,proc.stdin,{signal})}
  catch(e){failure=e;proc.kill()}
  const error=await done;
  signal?.throwIfAborted();
  if(failure && failure.code!=='EPIPE')throw failure;
  if(error||failure)throw error||failure;
}

// Backpressure pauses decoding while the GPU processes the current window.
async function* decode(file,w,h,signal){
  const {proc,done}=launch(['-i',file,'-map','0:v:0','-an','-fps_mode','passthrough',
    '-pix_fmt','yuv420p','-f','rawvideo','pipe:1'],signal,false);
  const size=w*h+2*Math.ceil(w/2)*Math.ceil(h/2);
  let offset=0, frame=Buffer.allocUnsafe(size);
  try{
    for await(const part of proc.stdout){
      for(let i=0;i<part.length;){
        const n=part.copy(frame,offset,i,i+Math.min(size-offset,part.length-i));
        offset+=n;i+=n;
        if(offset===size){yield frame;frame=Buffer.allocUnsafe(size);offset=0}
      }
    }
    const err=await done;
    if(err)throw err;
    if(offset)throw Error('视频解码得到不完整帧');
  } finally {
    if(proc.exitCode===null)proc.kill();
    await done;
  }
}

function rawInput(w,h,rate){
  return ['-f','rawvideo','-pix_fmt','yuv420p','-s',w+'x'+h,'-framerate',rate,'-i','pipe:0'];
}

function blend(left,right,idx){
  // Both predictions represent exactly the same source PTS, never adjacent frames.
  const a=idx+1, b=overlap+1-a;
  for(let i=0;i<left.length;i++)left[i]=(left[i]*b+right[i]*a+2)>>2;
  return left;
}

async function* joined(parts,w,h,signal,onProgress){
  let pending=[];
  for(const [i,part] of parts.entries()){
    const next=[];
    let n=0;
    onProgress(90+Math.floor(6*i/parts.length),'正在融合接缝 · '+(i+1)+' / '+parts.length);
    for await(const frame of decode(part.file,w,h,signal)){
      const k=n++;
      if(k>=part.count)continue; // discard right padding
      const out=k<pending.length ? blend(pending[k],frame,k) : frame;
      if(i+1<parts.length && k>=part.count-overlap)next.push(out);
      else yield out;
    }
    if(n<part.count || n>part.padded)throw Error('超分片段帧数异常，已停止合并');
    pending=next;
  }
}

async function assemble({work,info,w,h,parts,signal,source,onProgress}){
  const filter=path.join(work,'clock.txt');
  const silent=path.join(work,'picture.mp4');
  const result=path.join(work,'final.mp4');
  await fs.writeFile(filter,"settb=1/"+info.rate+",setpts='"+clockExpression(info.pts)+"'");
  const {stdout}=await run(ffmpegPath,['-version'],{windowsHide:true,signal});
  const old=/ffmpeg version n?[456]\./.test(stdout);
  await encode([...rawInput(w,h,info.rate+'/'+info.tail),old?'-filter_script:v':'-/filter:v',filter,
    '-fps_mode','passthrough','-enc_time_base:v','1:'+info.rate,'-video_track_timescale',String(info.rate),
    '-c:v','libx264','-bf','0','-crf','16','-preset','fast','-threads','4',silent],
    joined(parts,w,h,signal,onProgress),signal);
  onProgress(97,'正在还原原片音轨并核对时间戳');
  // Copy all audio tracks from the original once, including delayed starts.
  const videoStart=Number(info.start_time)||0;
  let transcoded=false;
  if(info.audio.length){
    const mux=codec=>run(ffmpegPath,[...base,'-copyts','-itsoffset',String(videoStart),'-i',silent,
      '-i',source,'-map','0:v:0','-map','1:a','-c:v','copy','-c:a',codec,
      ...(codec==='aac'?['-b:a','256k']:[]),'-movflags','+faststart',result],{windowsHide:true,signal});
    try{await mux('copy')}catch(e){
      if(!/not currently supported|could not find tag|unsupported codec|not supported in container/i.test(e.stderr||''))throw e;
      await mux('aac');transcoded=true;
    }
  } else await fs.rename(silent,result);
  const check=await timeline(result,signal);
  if(check.pts.length!==info.pts.length || check.audio.length!==info.audio.length ||
     Math.abs(check.seconds-info.seconds)>0.001 ||
     check.pts.some((p,i)=>Math.abs(p/check.rate-info.pts[i]/info.rate)>0.0001))
    throw Error('合并校验失败，帧数、时间戳或音轨与原片不一致');
  return {result,transcoded};
}

function frameBudget(gpu,w,h){
  const free=gpu?.vramFreeMB ?? gpu?.vramTotalMB ?? 8192;
  const pixels=Math.max(w*h,1e6);
  const groups=Math.floor(Math.max(1,free/1024-4)*1.25e6/pixels);
  return 4*Math.max(1,Math.min(groups,6))+1;
}

function checkpointDir(mediaDir,jobId){
  if(!jobId||!mediaDir)return null;
  return path.join(path.dirname(mediaDir),'vsr-checkpoints',createHash('sha256').update(jobId).digest('hex'));
}
export async function clearSegments(mediaDir,jobId){
  const dir=checkpointDir(mediaDir,jobId);
  if(dir)await fs.rm(dir,{recursive:true,force:true,maxRetries:2});
}
async function digest(file,signal){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file,{signal}))hash.update(chunk);
  return hash.digest('hex');
}
export async function segmentedVideo({source,mediaDir,scale,gpu,render,onProgress,signal,release,mode,jobId,identity,onCheckpoint}){
  const cache=checkpointDir(mediaDir,jobId);
  const work=await fs.mkdtemp(path.join(path.dirname(mediaDir),'vsr-'));
  let stream;
  try{
    onProgress(9,'读取视频帧和原始时间戳');
    const info=await timeline(source,signal);
    const {width,height,pts}=info;
    const w=width*scale,h=height*scale;
    if(!Number.isInteger(w)||!Number.isInteger(h)||w%2||h%2)throw Error('超分目标尺寸需要为偶数');
    // Kandinsky pads internally to 8n+1 and decimates inputs above ~25 fps.
    // Use a 24 fps transport clip only; assemble() restores the original frame timestamps.
    const kandinsky=mode==='upscale_kandinsky';
    const stride=kandinsky?8:4;
    const minimum=stride+1;
    const budget=frameBudget(gpu,w,h);
    const highRes=kandinsky && w*h>1920*1080;
    let tiledDecode=kandinsky && (highRes || (gpu?.vramTotalMB||0)<=10240);
    let limit=highRes?9:Math.max(minimum,Math.floor((budget-1)/stride)*stride+1);
    const transportRate=kandinsky?'24':(info.avg_frame_rate && info.avg_frame_rate!=='0/0'?info.avg_frame_rate:'24');
    const parts=[],buffer=[];
    // Only reuse a contiguous prefix of verified output windows for the very same source and recipe.
    const key=cache?JSON.stringify([2,mode,scale,overlap,identity,await digest(source,signal)]):'';
    const manifest=cache&&path.join(cache,'index.json');
    const records=[];
    if(cache){

      const saved=await fs.readFile(manifest,'utf8').then(JSON.parse).catch(()=>null);
      if(saved?.key===key && Array.isArray(saved.parts)){
        let cursor=0;
        for(const r of saved.parts){
          const file=path.join(cache,records.length+'.mp4');
          if(!r||r.start!==cursor||!Number.isInteger(r.count)||r.count<=overlap||
            r.count>25||cursor+r.count>pts.length||r.padded!==Math.max(minimum,Math.ceil((r.count-1)/stride)*stride+1))break;
          if(await digest(file,signal).catch(()=>null)!==r.hash)break;
          records.push(r);
          cursor+=r.count-overlap;
          if(cursor+overlap===pts.length)break;
        }
      }
      onCheckpoint?.(records.length);
    }
    stream=decode(source,width,height,signal);
    let start=0;
    while(start<pts.length){
      signal.throwIfAborted();
      const done=records[parts.length];
      const count=done?.count??Math.min(limit,pts.length-start);
      while(buffer.length<count){
        const item=await stream.next();
        if(item.done)throw Error('源视频解码帧数不足');
        buffer.push(item.value);
      }
      const padded=Math.max(minimum,Math.ceil((count-1)/stride)*stride+1);
      const frames=buffer.slice(0,count);
      while(frames.length<padded)frames.push(frames.at(-1));
      const input=path.join(work,'input.mp4');
      const label='分段超分 · 第 '+(parts.length+1)+' 段 · '+(start+1)+'–'+(start+count)+' / '+pts.length+' 帧';
      const firstNew=start+(start?overlap:0);
      const stage=(p=0,msg='')=>{
        const processed=firstNew+(start+count-firstNew)*Math.max(0,Math.min(100,p))/100;
        onProgress(12+Math.floor(780*processed/pts.length)/10,label+(msg?' · '+msg:''));
      };
      if(done){
        stage(100,'断点续跑 · 已校验并复用');
        parts.push({file:path.join(cache,parts.length+'.mp4'),count,padded});
        if(start+count===pts.length)break;
        buffer.splice(0,count-overlap);
        start+=count-overlap;
        continue;
      }
      stage();
      await encode([...rawInput(width,height,transportRate),
        '-c:v','libx264','-preset','ultrafast','-crf','0',input],frames,signal);
      let output;
      try {
        output=await render({input,work,stage,tiledDecode});
      }catch(e){
        signal.throwIfAborted();
        if(!oom.test(e.message))throw e;
        if(kandinsky && !tiledDecode){
          tiledDecode=true;
          stage(0,'显存不足，切换分块解码');
        }else{
          if(padded<=minimum)throw Error('缩短到每段 '+minimum+' 帧后显存仍不足，请'+(scale===4?'改用 2× 或':'')+'释放显存再试');
          limit=stride*Math.max(1,Math.floor((padded-1)/(2*stride)))+1;
          stage(0,'显存不足，缩短为每段 '+limit+' 帧后重试');
        }
        await release?.();
        continue;
      }
      const out=await videoInfo(output,signal);
      if(out.width!==w || out.height!==h)throw Error('超分输出尺寸异常，预期 '+w+'×'+h+'，实际 '+out.width+'×'+out.height);
      if(cache){
        const video=await timeline(output,signal);
        if(video.pts.length<count||video.pts.length>padded)throw Error('超分片段帧数不足，已保留之前的进度');
        const file=path.join(cache,parts.length+'.mp4');
        await fs.mkdir(cache,{recursive:true});
        await fs.copyFile(output,file+'.tmp');
        await fs.rename(file+'.tmp',file);
        if(path.dirname(output)===work)await fs.unlink(output).catch(()=>{});
        output=file;
        records.push({start,count,padded,hash:await digest(file,signal)});
        await fs.writeFile(manifest+'.tmp',JSON.stringify({key,parts:records}));
        await fs.rename(manifest+'.tmp',manifest);
        onCheckpoint?.(records.length);
      }
      parts.push({file:output,count,padded});
      if(start+count===pts.length)break;
      buffer.splice(0,count-overlap);
      start+=count-overlap;
    }
    if(!(await stream.next()).done)throw Error('源视频时间戳与实际帧数不一致');
    const {result,transcoded}=await assemble({work,info,w,h,parts,signal,source,onProgress});
    signal.throwIfAborted();
    const name='upscale_'+randomUUID()+'.mp4';
    const fullPath=path.join(mediaDir,name);
    await fs.rename(result,fullPath);
    await clearSegments(mediaDir,jobId).catch(()=>{});
    onCheckpoint?.(0);
    return {files:[{fullPath,url:'/media/'+name,mediaType:'video',itemType:'output',nodeId:'merged'}],
      meta:{width:w,height:h,durationSec:info.seconds,fps:pts.length/info.seconds,frames:pts.length,
        segments:parts.length,audio:info.audio.length?(transcoded?'aac':'copy'):'none'}};
  } finally {
    await stream?.return().catch(()=>{});
    await fs.rm(work,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
  }
}
