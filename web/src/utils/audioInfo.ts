export function audioFormat(track?:{sampleRate:number;channels:number;url:string}){
  if(!track?.url)return '等待音频';
  return [track.sampleRate>0?track.sampleRate+' Hz':'',track.channels>0?track.channels+' 声道':'']
    .filter(Boolean).join(' · ')||'音频参数未知';
}

// Downsample the whole track, preserving peaks. No synthetic signal on missing samples.
export function previewPeaks(peaks?:number[],limit=48){
  if(!peaks?.length)return [];
  if(peaks.length<=limit)return peaks;
  const out:number[]=Array(limit).fill(0);
  peaks.forEach((value,i)=>{
    const index=Math.floor(i*limit/peaks.length);
    out[index]=Math.max(out[index],value);
  });
  return out;
}
