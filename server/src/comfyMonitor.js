import { createProgressTracker, outputPhase } from './renderProgress.js';
import { setTimeout as sleep } from 'node:timers/promises';
// A prompt is submitted only once. Poll failures must never replay the graph.
const offlineCodes = new Set(['ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','ENOTFOUND','EAI_AGAIN']);
const offline = err => offlineCodes.has(err?.cause?.code || err?.code);
export async function retryComfyRead(read, attempts=4, signal) {
  for(let i=0; ;i++){
    signal?.throwIfAborted();
    try { return await read(); }
    catch(err){
      signal?.throwIfAborted();
      if(i+1>=attempts || err.noRetry) throw err;
      await sleep(300*2**i, undefined, {signal});
    }
  }
}

export async function monitorPrompt(bridge, id, {endpoint, timeoutMs, pollIntervalMs, segment, graph, signal}) {
  signal?.throwIfAborted();
  if (bridge.promptListeners.has(id)) throw Error('正在核对同一渲染任务，请勿重复恢复');
  const cloud=bridge.mode==='cloud';
  const managed=!cloud && bridge.activeChild;
  const historyUrl=endpoint+'/history/'+encodeURIComponent(id);
  const headers=bridge.getRequestHeaders({}, endpoint);
  // Stop outstanding polling requests immediately after WS terminal events, too.
  const polling = new AbortController();
  const deadline = ms => AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : []),
    ...(polling.signal.aborted ? [] : [polling.signal])]);
  const getHistory=async ms=>{
    const res=await fetch(historyUrl,{headers,signal:deadline(ms)});
    if(!res.ok) throw Error('HTTP '+res.status);
    return (await res.json())?.[id];
  };
  const checkError=entry=>{
    const status=entry?.status;
    if(status?.status_str!=='error') return;
    const event=status.messages?.find(m=>['execution_error','execution_interrupted'].includes(m?.[0]));
    const error=Error(event?.[0]==='execution_interrupted'?'已手动停止渲染':
      event?.[1]?.exception_message || 'ComfyUI 执行出错，请查看引擎日志');
    error.noRetry=true;
    throw error;
  };
  const result=await new Promise((resolve,reject)=>{
    let timer, pollTimer, hard=0, failures=0, missing=0, stale=0, lastNote=0;
    const current=()=>bridge.promptListeners.get(id)===listener;
    const onAbort=()=>finish(signal.reason);
    const finish=(err,record)=>{
      clearTimeout(timer);
      clearTimeout(pollTimer);
      signal?.removeEventListener('abort',onAbort);
      if(current())bridge.promptListeners.delete(id);
      polling.abort();
      if(err)reject(err);
      else resolve(record);
    };
    const listener={
      segment, lastStep:Date.now(), track:segment ? null : createProgressTracker(graph),
      resolve:entry=>finish(null,entry),
      reject:err=>finish(err),
    };
    const note=(message,urgent=false)=>{
      if(!current() || !segment || (!urgent && Date.now()-lastNote<12000))return;
      lastNote=Date.now();
      bridge.onStageUpdate?.(id,{message,heartbeat:true});
    };
    const poll=async()=>{
      if(!current()) return;
      if(endpoint!==bridge.baseUrl)throw Error('执行期间 ComfyUI 地址已切换，请核对原引擎队列');
      bridge.ensureWebSocket();
      const histTimeout=cloud?15000:10000;
      let entry, histError;
      try{entry=await getHistory(histTimeout)}catch(err){histError=err}
      if(!current())return;
      checkError(entry);
      if(entry?.status?.completed) return finish(null,entry);
      // Short WS grace only. Traffic from unrelated jobs cannot keep a missing prompt alive forever.
      if(histError && Date.now()-bridge.lastWsActivityAt<15000 && ++stale<=5) return;
      let q, queueError;
      try { q=await bridge.engineQueue(polling.signal); } catch(err) {queueError=err}
      if(!current())return;
      if(q){
        hard=failures=0;
        const running=q.running.includes(id);
        if(running || q.pending.includes(id)){
          missing=stale=0;
          if (!segment && !listener.hasStage && listener.engineRunning !== running) {
            listener.engineRunning = running;
            bridge.onStageUpdate?.(id, running ?
              outputPhase('engine','引擎已接单 · 等待节点回报…') :
              outputPhase('pending','已提交 · 等待 ComfyUI 调度…'));
          }
          const seconds=Math.floor((Date.now()-listener.lastStep)/1000);
          if(seconds>=15)note(running?'引擎仍在执行，'+seconds+' 秒未返回新步数':'等待 ComfyUI 调度');
          return;
        }
        // The prompt can finish between the two reads. Allow history to catch up.
        if(++missing<6) {
          note('正在核对引擎结果');
          return;
        }
        try{entry=await getHistory(histTimeout)}catch{entry=null}
        if(!current())return;
        checkError(entry);
        if(entry?.status?.completed)return finish(null,entry);
        throw Error('ComfyUI 队列中未找到该任务，且多次未能读取结果，请核对引擎历史后再重试');
      }
      missing=0;
      let statsError;
      try{
        const stats=await fetch(endpoint+'/system_stats',{headers,signal:deadline(cloud?10000:6000)});
        if(!current())return;
        if(stats.ok) {
          hard=failures=0;
          if(++stale>=24 && !segment)throw Object.assign(Error('引擎在线但无法核对任务状态，请检查 ComfyUI 队列'),{noRetry:true});
          note('引擎在线，正在恢复进度连接');
          return;
        }
      }catch(err){if(err.noRetry)throw err;statsError=err}
      if(!current())return;
      hard=offline(histError)&&(offline(queueError)||offline(statsError))?hard+1:0;
      failures++;
      note('引擎暂未响应，保留片段并重新连接');
      if(hard<4 && failures<12)return;
      // On Windows a busy CUDA process can stall all three HTTP endpoints for minutes.
      if(segment && managed && managed===bridge.activeChild && managed.exitCode===null && !managed.killed)return;
      if(segment && !hard && !managed)return;
      bridge.connected=false;
      bridge.remoteGpu=null;
      bridge.closeWebSocket();
      bridge.broadcast?.({type:'comfy_status',status:bridge.getEndpointState()});
      throw Object.assign(Error('ComfyUI 连接已断开，无法确认引擎状态，请核对原任务后再试'),{unconfirmed:true});
    };
    const schedule=()=>{
      if(current())pollTimer=setTimeout(()=>poll().then(schedule,listener.reject),pollIntervalMs);
    };
    bridge.promptListeners.set(id,listener);
    signal?.addEventListener('abort',onAbort,{once:true});
    if(timeoutMs>0)timer=setTimeout(()=>{
      finish(Error('ComfyUI 渲染超过设定时限，已请求停止'));
      bridge.interrupt(id,endpoint).catch(()=>{});
    },timeoutMs);
    schedule();
  });
  // A polling completion already contains the output. A WS completion may precede history publication.
  if(result?.outputs)return result;
  return retryComfyRead(async()=>{
    const entry=await getHistory(cloud?25000:15000);
    checkError(entry);
    if(!entry?.outputs || entry.status?.completed === false)throw Error('ComfyUI 已结束，但渲染产物尚未写入历史');
    return entry;
  },5,signal);
}
