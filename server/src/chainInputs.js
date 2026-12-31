// A chain may mix new renders and immutable versions. Resolve in canvas order,
// not in completion order. Old queued jobs still use the legacy resolver.
export function resolveChainInputs(spec, output, qutu = false) {
  const frames = [], videos = [], images = [];
  const videoRefs = [];
  const deps = new Set(spec.dependsOnNodeIds || []);
  let dynamicVideo = false;
  let contextUrl;
  if(spec.h3ContextSourceId && qutu)throw Error('H3 续接仅用于本地 H3 工作流');
  for (const input of spec.chainInputs) {
    const media = deps.has(input.id) ? output(input.id) : input;
    if (!media?.url) throw Error('上游素材不可用，请检查上游任务和固定版本');
    if (spec.h3ContextSourceId && input.id===spec.h3ContextSourceId) {
      if(media.kind!=='video')throw Error('H3 续接的上游必须是视频');
      contextUrl=media.url;
      continue;
    }
    if (media.kind === 'video') {
      if (!media.lastFrameUrl) videoRefs.push(media.url);
      if (!qutu || !media.lastFrameUrl) videos.push(media.url);
      if (qutu && !media.lastFrameUrl) continue;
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
  if(spec.h3ContextSourceId){
    if(!contextUrl)throw Error('H3 续接缺少上一段视频');
    spec.h3ContextUrl=contextUrl;
    delete spec.h3ContextSourceId;
  }
  // The singular field can point to a source whose tail has already become a frame.
  // Resolve the explicit video list again after all upstream jobs have finished.
  if (qutu || Array.isArray(spec.refVideoUrls)) spec.refVideoUrls = videoRefs;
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
  spec.refImageUrls = qutu ? frames : [...new Set(frames)];
  // Recipes should be replayable independently of the original chain.
  delete spec.chainInputs;
  delete spec.framePins;
  delete spec.dependsOnNodeIds;
}
