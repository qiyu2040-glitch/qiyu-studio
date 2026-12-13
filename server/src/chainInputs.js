// A chain may mix new renders and immutable versions. Resolve in canvas order,
// not in completion order. Old queued jobs still use the legacy resolver.
export function resolveChainInputs(spec, output) {
  const frames = [], videos = [], images = [];
  const deps = new Set(spec.dependsOnNodeIds || []);
  let dynamicVideo = false;
  for (const input of spec.chainInputs) {
    const media = deps.has(input.id) ? output(input.id) : input;
    if (!media?.url) throw Error('上游素材不可用，请检查上游任务和固定版本');
    if (media.kind === 'video') {
      videos.push(media.url);
      if (media.lastFrameUrl) {
        frames.push(media.lastFrameUrl);
        if (deps.has(input.id)) dynamicVideo = true;
      } else if (['i2v','flf2v'].includes(spec.mode) && !frames.length && !spec.framePins?.some(p=>p.role==='first')) {
        throw Error('所选视频缺少尾帧，请先提取尾帧或更换版本');
      }
    } else {
      images.push(media.url);
      frames.push(media.url);
    }
  }
  if (videos.length) spec.refVideoUrl = videos[0];
  if (spec.mode?.startsWith('upscale_')) {
    const source = spec.kind === 'video' ? videos[0] : images[0];
    if (source) spec.sourceMediaUrl = source;
  }
  if (frames.length) {
    spec.firstFrameUrl = frames[0];
    spec.lastFrameUrl = frames[1];
    if (dynamicVideo && spec.mode === 't2v') spec.mode = 'i2v';
  }
  for (const pin of spec.framePins || []) {
    if (pin.role === 'first') spec.firstFrameUrl = pin.url;
    if (pin.role === 'last') spec.lastFrameUrl = pin.url;
    frames.push(pin.url);
  }
  spec.refImageUrls = [...new Set(frames)];
  // Recipes should be replayable independently of the original chain.
  delete spec.chainInputs;
  delete spec.framePins;
  delete spec.dependsOnNodeIds;
}
