// Same H3 estimate for storyboard planning and the node console.
export function storyVram(node:{resolutionTier?:string;modelPreset?:string;clipDuration?:number;videoMode?:string;advanced?:{latentUpscale?:boolean}}) {
  let base = 11.4;
  if (node.resolutionTier === '384P') base = 10.6;
  else if (node.resolutionTier === '480P') base = 12.1;
  else if (node.resolutionTier === '544P') base = 13.0;
  else if (node.resolutionTier === '768P') base = 14.9;
  else if (node.resolutionTier === '1080P') base = 21.5;
  if (node.modelPreset === 'h3-cinema-pro' || node.modelPreset === 'h3-fl2va-quality20') base += 0.4;
  if ((node.clipDuration || 5) >= 10) base += 0.7;
  if (node.videoMode === 'ref2va') base += 0.4;
  if (node.advanced?.latentUpscale) base += 0.6;
  return (node.resolutionTier === '1080P' ? Math.min(28.0, base) : Math.min(15.6, base)).toFixed(1);
}
