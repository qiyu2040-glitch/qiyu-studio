import {loopbackPort} from './comfyMemory.js';

const file = value => typeof value === 'string' ? value.split(/[\\/]/).pop().toLowerCase() : '';
const moss = 'moss_image_sft_bf16.safetensors';
export function modelIdentity(graph) {
  const nodes = Object.values(graph || {});
  const models = nodes.map(n=>file(n?.inputs?.unet_name || n?.inputs?.ckpt_name)).filter(Boolean);
  const primary = models.length === 1 ? models[0] : '';
  const guanlan = primary === moss && nodes.some(n=>file(n?.inputs?.lora_name)==='kook-moss-sft-观澜.safetensors');
  return {primary,guanlan};
}

// The interrupt response precedes teardown. Only the cancelled job's own auto-clean
// policy can authorize a cold switch. Never delete, interrupt, or re-submit any work.
export async function prepareGuanlan({bridge, previous, model, current, policy, notify,
    wait = ms => new Promise(resolve=>setTimeout(resolve,ms))}) {
  if (!model.guanlan || !previous?.primary || previous.primary === model.primary ||
      !previous.auto || !previous.id || Date.now() - previous.at > 120000) return;
  const allowed = () => current() && loopbackPort(bridge) && bridge.activeProfileId === 'local-default' &&
    previous.endpoint === bridge.baseUrl && policy()?.autoClearAfterVideo && policy()?.unloadModelsOnClear;
  try {
    if (!allowed()) return;
    notify('等待上一模型退出…');
    const deadline = Date.now() + 45000;
    for (let i=0; i<90 && allowed() && Date.now()<deadline; i++) {
      const q = await bridge.engineQueue();
      if (!allowed() || q.pending.length || q.running.some(id=>id!==previous.id)) return;
      if (q.running.length) { await wait(500); continue; }
      notify('观澜换模 · 释放上一模型缓存…');
      if (allowed() && await bridge.freeVram({unloadModels:true,freeMemory:true})) {
        // /free only sets a flag. Let the worker unload before starting the next
        // model. A timeout or unsupported device must not turn into a job error.
        const limit = Date.now()+8000;
        for (let poll=0;poll<16 && allowed() && Date.now()<limit;poll++) {
          await wait(500);
          if (!allowed()) break;
          if (!bridge.getRequestHeaders) { await wait(1000); break; }
          try {
            const r=await fetch(previous.endpoint+'/system_stats',{
              headers:bridge.getRequestHeaders(),redirect:'error',signal:AbortSignal.timeout(1000)
            });
            const gpu=r.ok && (await r.json()).devices?.find(d=>d.type==='cuda' || /^cuda:/.test(d.name));
            if (!gpu || !Number.isFinite(gpu.vram_free) || !gpu.vram_total) {
              await wait(1000); break;
            }
            if (gpu.vram_free >= Math.min(11*1024**3,gpu.vram_total*.75)) break;
          } catch { break; }
        }
        return true;
      }
      return;
    }
  } catch { /* Optional cleanup must never block normal submission on an unavailable counter/endpoint. */ }
}
