// Offline FFmpeg integration test. No remote model calls or production assets.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {STUDIO_CONFIG} from '../src/config.js';
import {segmentedVideo} from '../src/segmentedVideo.js';

const exec=promisify(execFile);
const ff=async (...args)=>(await exec(STUDIO_CONFIG.ffmpegPath,['-v','error','-nostdin','-y',...args],{windowsHide:true})).stdout;
const digest=(file,track)=>ff('-i',file,'-map',track,'-c','copy','-f','hash','-');
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-vsr-check-'));
const mediaDir=path.join(dir,'media');
await fs.mkdir(mediaDir);
const source=path.join(mediaDir,'test.mp4');
try{
  for(const mode of ['vfr','silent','cancel','broken','kandinsky']){
    await ff('-f','lavfi','-i','testsrc2=size=128x96:rate=60:duration=1.5',
      ...(mode==='vfr'?['-f','lavfi','-i','sine=duration=1.57:sample_rate=44100','-af','adelay=12','-c:a','aac']:['-an']),
      '-vf',mode==='vfr'?"select='eq(mod(n,5),0)+eq(mod(n,5),3)'":mode==='kandinsky'?'trim=end_frame=23':'trim=end_frame=3',
      '-fps_mode','passthrough','-c:v','libx264',source);
    const controller=new AbortController();
    let attempts=0,releases=0,progress=0,reused=0;
    const processVideo=()=>segmentedVideo({source,mediaDir,scale:2,gpu:{vramFreeMB:8100},
      jobId:mode==='kandinsky'?'test-resume':undefined,
      mode:mode==='kandinsky'?'upscale_kandinsky':undefined,
      signal:controller.signal,release:()=>{releases++},
      onProgress:(p,label)=>{if(label?.includes('已校验并复用'))reused++;progress=Math.max(progress,p)},
      render:async({input,work})=>{
        attempts++;
        if(mode==='kandinsky'&&attempts===2)throw Error('test-interruption');
        if(mode==='kandinsky'){
          const {stdout}=await exec(STUDIO_CONFIG.ffprobePath,['-v','error','-show_entries','stream=avg_frame_rate,nb_frames','-of','json',input],{windowsHide:true});
          const [clip]=JSON.parse(stdout).streams;
          assert.equal(clip.avg_frame_rate,'24/1');
          assert.equal(Number(clip.nb_frames)%8,1);
        }
        if(mode==='vfr' && attempts===1)throw Error('CUDA out of memory');
        if(mode==='cancel'){controller.abort();controller.signal.throwIfAborted()}
        const output=path.join(work,attempts+'.mp4');
        await ff('-i',input,'-vf','scale=iw*2:ih*2','-fps_mode','passthrough',
          ...(mode==='broken'?['-frames:v','1']:[]),'-c:v','libx264','-crf','0',output);
        return output;
      }});
    if(mode==='cancel')await assert.rejects(processVideo(),{name:'AbortError'});
    else if(mode==='broken')await assert.rejects(processVideo(),/帧数/);
    else{
      if(mode==='kandinsky')await assert.rejects(processVideo(),/test-interruption/);
      const {files,meta}=await processVideo();
      if(mode==='kandinsky'){
        assert.equal(reused,1);
        assert.equal(attempts,meta.segments+1);
        await fs.rmdir(path.join(dir,'vsr-checkpoints'));
      }
      assert.equal(meta.frames,mode==='vfr'?36:mode==='kandinsky'?23:3);
      if(mode==='kandinsky'){
        assert(meta.segments>1);
        const {stdout}=await exec(STUDIO_CONFIG.ffprobePath,['-v','error','-show_entries','stream=avg_frame_rate','-of','json',files[0].fullPath],{windowsHide:true});
        assert.equal(JSON.parse(stdout).streams[0].avg_frame_rate,'60/1');
      }
      assert.equal(files.length,1);
      assert.equal(progress,97);
      if(mode==='vfr'){
        assert.equal(releases,1);
        assert(meta.segments>1);
        assert.equal(await digest(source,'0:a'),await digest(files[0].fullPath,'0:a'));
      }else assert.equal(meta.audio,'none');
      await fs.unlink(files[0].fullPath);
    }
    assert.deepEqual(await fs.readdir(dir),['media']);
    assert.deepEqual(await fs.readdir(mediaDir),['test.mp4']);
    console.log('PASS',mode,attempts,'attempts');
  }
}finally{await fs.rm(dir,{recursive:true,force:true})}
