// Keep only node classes and timings. Never broadcast the submitted graph.
const stages = [
  [/lora.*load|load.*lora/i, 'adapter', '加载 LoRA'],
  [/checkpoint|unetloader|diffusionmodelload|load.*model|modelloader/i, 'model', '加载模型'],
  [/cliploader|textencoderloader/i, 'model', '加载文本编码器'],
  [/vaeloader/i, 'model', '加载 VAE'],
  [/textencode|encode.*text/i, 'encode', '文本编码'],
  [/vaeencode/i, 'encode', 'VAE 编码'],
  [/vaedecode|decode.*vae/i, 'decode', 'VAE 解码'],
  [/save|videocombine|muxvideo/i, 'save', '保存输出'],
  [/samplerselect|scheduler|modelsampling|sigmas/i, 'prepare', '准备采样参数'],
  [/upscale|videosr|superresolution/i, 'upscale', '超分放大'],
  [/ksampler|samplercustom|diffusionsampler|videosampler|imagesampler/i, 'sample', '采样'],
  [/empty.*latent/i, 'prepare', '准备潜空间'],
  [/^load(image|audio|video)/i, 'input', '读取素材'],
];
export function createProgressTracker(graph, clock = Date.now) {
  const classes = new Map(Object.entries(graph || {}).map(([id, node]) =>
    [id, String(node?.class_type || '').slice(0, 96)]));
  let state, label, intervals;
  return (type, data) => {
    const now = clock();
    const node = String(data.node ?? state?.node ?? '');
    const cls = classes.get(node) || '';
    const counts = type === 'progress';
    const { value, max } = data;
    if (counts && (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0 || value < 0 || value > max)) return;
    if (state && node === state.node && counts && state.total === max && value === state.step) return;
    // A reset or a changed denominator starts a separate pass, with its own rate.
    if (!state || node !== state.node || !counts || (state.total && (state.total !== max || value < state.step))) {
      const stage = stages.find(([re]) => re.test(cls));
      label = stage?.[2] || (cls ? '执行 ' + cls : '引擎处理中');
      state = { node, nodeType:cls, phase:stage?.[1] || 'other', startedAt:now, updatedAt:now };
      intervals = [];
    }
    if (counts) {
      if (state.phase === 'sample' && value > 0) {
        if (state.step > 0 && now > state.updatedAt) {
          state.stepMs = (now - state.updatedAt) / (value - state.step);
          intervals.push(state.stepMs);
          if (intervals.length > 5) intervals.shift();
          state.samples = intervals.length;
          state.averageMs = intervals.reduce((s,x) => s+x,0) / intervals.length;
        } else if (value === 1 && now > state.startedAt) {
          state.firstMs = now - state.startedAt;
        }
      }
      state.step = value;
      state.total = max;
    }
    state.updatedAt = now;
    const sampling = state.phase === 'sample';
    const message = sampling && !state.step ? '首步准备与计算中 · 等待采样回报' :
      label + (counts ? ' ' + value + '/' + max + (sampling ? ' 步' : '') : '…');
    return { progress: counts ? 100 * value / max : 0, indeterminate: !counts, message, live:{...state} };
  };
}

export function outputPhase(phase, message) {
  const now = Date.now();
  return {progress:0, indeterminate:true, message, live:{phase, startedAt:now, updatedAt:now}};
}
