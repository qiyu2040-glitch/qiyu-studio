import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import sharp from 'sharp'
import {STUDIO_CONFIG} from '../src/config.js'
import {similar} from '../src/studioV2.js'
import {exportTimelineVideo,extractLastFrame,extractKeyframesStrip} from '../src/ffmpegService.js'
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qy-frame-'))
const file=path.join(dir,'test.mp4')
try{
for(const fps of [24,60,2]){
 execFileSync(STUDIO_CONFIG.ffmpegPath,['-v','error','-y','-f','lavfi','-i','color=c=red:s=96x64:r='+fps+':d=1','-f','lavfi','-i','anullsrc=d=2','-vf',"drawbox=color=blue:t=fill:enable='eq(n,"+(fps-1)+")'",'-c:v','libx264','-c:a','aac',file],{windowsHide:true})
 const last=await extractLastFrame(file,dir)
 const strip=await extractKeyframesStrip(file,dir,5)
 assert.equal(strip.frames.length,5)
 for(const f of [last, ...strip.frames])assert(fs.statSync(f.fullPath).size)
 for(const f of [last,strip.frames.at(-1)]){
   const b=await sharp(fs.readFileSync(f.fullPath)).raw().toBuffer()
   assert(b[2]>220&&b[0]<20)
 }
 console.log('PASS exact last blue frame, longer audio, fps',fps)
}
const options={outDir:dir,width:192,height:108,clips:Array.from({length:12},()=>({url:file,trimEnd:4})),resolvePath:p=>p}
await assert.rejects(exportTimelineVideo({...options,audioTracks:[{url:path.join(dir,'missing.wav')}]}),/音轨/)
await assert.rejects(exportTimelineVideo({...options,clips:[{url:file,trimStart:1.5}]}),/裁剪范围/)
const out=await exportTimelineVideo({...options,subtitles:[{text:'测试',startSec:0,endSec:1}]})
assert.equal(out.estimatedDuration,12)
console.log('timeline duration',out.meta.duration)
assert(Math.abs(out.meta.duration-12)<.1)
if(process.argv.includes('--long')){
const longFile=path.join(dir,'long.mp4')
execFileSync(STUDIO_CONFIG.ffmpegPath,['-v','error','-y','-f','lavfi','-i','color=c=green:s=96x64:r=24:d=16','-f','lavfi','-i','sine=frequency=440:duration=16','-c:v','libx264','-c:a','aac',longFile],{windowsHide:true})
const clips=Array.from({length:64},(_,i)=>({url:longFile,trimStart:0.2,trimEnd:15.22,speed:i%2?1.2:1}))
const long=await exportTimelineVideo({...options,clips,audioTracks:[{url:longFile,startTime:5}]})
console.log('64 segments',long.meta.duration,long.meta.videoDuration,long.estimatedDuration)
assert(Math.abs(long.meta.duration-long.estimatedDuration)<0.08)
assert(Math.abs(long.meta.videoDuration-long.estimatedDuration)<0.08)
}
const items=[]
for(const [id,bg] of [['A','red'],['B','blue'],['C','red'],['D','green']]){
 const file=path.join(dir,id+'.png')
 await sharp({create:{width:128,height:96,channels:3,background:bg}}).png().toFile(file)
 items.push({id,url:'/media/'+id+'.png',type:'image'})
}
const result=await similar({resolveMediaPath:u=>path.join(dir,path.basename(u))},items)
assert.deepEqual(result.pairs,[['A','C',0]])
console.log('PASS different solid colors excluded')
}finally{
 if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('qy-frame-'))fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
