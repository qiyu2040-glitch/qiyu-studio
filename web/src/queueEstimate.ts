import type {QueueJobItem as Job} from './types/canvas'

function medianOf(sorted:number[]){
  if(!sorted.length)return 0
  const half=Math.floor(sorted.length/2)
  return (sorted[half]+sorted[Math.floor((sorted.length-1)/2)])/2
}

/**
 * Compute rolling ETA accuracy statistics (mean absolute error & bias ratio)
 * from completed jobs that recorded both estimatedSec and elapsedSec.
 */
export function summarizeEtaAccuracy(jobs:Job[]){
  const ratios:number[]=[]
  const absErrors:number[]=[]
  for(const j of jobs){
    if(j.status!=='completed')continue
    const actual=Number(j.elapsedSec)
    const est=Number(j.estimatedSec)
    if(!Number.isFinite(actual)||actual<=0||!Number.isFinite(est)||est<=0)continue
    ratios.push(actual/est)
    absErrors.push(Math.abs(actual-est))
  }
  if(!ratios.length)return {samples:0,biasFactor:1,meanAbsErrorSec:0}
  ratios.sort((a,b)=>a-b)
  const rawBias=medianOf(ratios)
  const biasFactor=Math.max(0.75,Math.min(1.35,rawBias))
  const meanAbsErrorSec=Number((absErrors.reduce((a,b)=>a+b,0)/absErrors.length).toFixed(1))
  return {samples:ratios.length,biasFactor:Number(biasFactor.toFixed(3)),meanAbsErrorSec}
}

export function estimate(jobs:Job[],now:number,paused=false,resumeAt?:number|null){
  const pending=jobs.filter(j=>j.status==='queued'||j.status==='running')
  if(!pending.length)return ''
  if(paused&&!resumeAt)return '已暂停派发 · 恢复后重新估时'
  const key=(j:Job)=>JSON.stringify([j.engineType,j.kind,j.modelPreset,j.renderMode,j.workload])
  const history=new Map<string,number[]>()
  const ratiosByKey=new Map<string,number[]>()
  for(const j of jobs){
    if(j.status!=='completed'||!Number.isFinite(j.elapsedSec)||!(j.elapsedSec!>0))continue
    const k=key(j)
    if(!history.has(k))history.set(k,[])
    history.get(k)!.push(j.elapsedSec!)
    if(Number.isFinite(j.estimatedSec)&&j.estimatedSec!>0){
      if(!ratiosByKey.has(k))ratiosByKey.set(k,[])
      ratiosByKey.get(k)!.push(j.elapsedSec!/j.estimatedSec!)
    }
  }
  for(const values of history.values())values.sort((a,b)=>a-b)
  for(const ratios of ratiosByKey.values())ratios.sort((a,b)=>a-b)
  let running=0,queued=0,unknown=0
  for(const j of pending){
    const start=typeof j.startedAt==='number'?j.startedAt:Date.parse(j.startedAt||'')
    const active=j.status==='running'
    const age=active&&Number.isFinite(start)?Math.max(0,(now-start)/1000):0
    const k=key(j)
    const samples=history.get(k)||[]
    const median=medianOf(samples)
    const keyRatios=ratiosByKey.get(k)||[]
    const bias=keyRatios.length?Math.max(0.75,Math.min(1.35,medianOf(keyRatios))):1
    // A single node's sampling percentage is not an end-to-end completion ratio.
    const rawProjected=active&&!j.live&&!j.indeterminate&&j.progress>15&&j.progress<100&&age>5?age*100/j.progress:0
    const projected=rawProjected?rawProjected*(0.5+0.5*bias):0
    const duration=median>age&&projected?median*.4+projected*.6:projected||median
    if(!Number.isFinite(duration)||duration<=age){unknown++;continue}
    if(active)running+=duration-age
    else queued+=duration
  }
  const delay=paused&&resumeAt?Math.max(0,(resumeAt-now)/1000):0
  const total=Math.ceil(Math.max(running,delay)+queued)
  const span=total>=120?Math.ceil(total/60)+' 分钟':total+' 秒'
  if(unknown)return (running+queued>0?'已估部分约 '+span+' · ':'')+unknown+' 项待估时'
  return '预计剩余约 '+span+' · 约 '+new Date(now+total*1000).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit'})+' 完成'
}
