import {planStoryRefs,storyKey} from './storyRefs.ts';
import type {ScriptShot, ScriptBible, CanvasNode} from '../types/canvas';

export function shotPrompt(shot:ScriptShot,bible?:ScriptBible|null){
  // Rebuild from the edited cast field, ignoring stale picture tags from the previous prompt.
  const refs=planStoryRefs([{...shot,h3Prompt:''}],bible||null,[]).byShot[0];
  const cast=bible?.characters?.filter(c=>refs.some(r=>r.kind==='character'&&storyKey(c.name)===storyKey(r.name)))||[];
  const location=bible?.locations?.find(l=>storyKey(l.name)===storyKey(shot.location));
  const visual=[cast.length?cast.map(c=>'<Picture '+c.slot+'> '+c.name+(c.appearanceLock?' '+c.appearanceLock:'')).join('，'):shot.character,
    shot.scale,shot.camera,shot.location&&shot.visual?.startsWith(shot.location)?undefined:shot.location,location?.lighting,location?.atmosphere,shot.visual,bible?.visualStyle,bible?.colorPalette,shot.transitionNote];
  return ['integrated_multimodal_description:', '[Shot 1] '+[...new Set(visual.filter(Boolean))].join('。'),
    'overall_soundscape: '+(shot.dialogueAudio||'现场环境声'),'non_diegetic_music: N/A'].join('\n');
}

export function patchShot(s:ScriptShot,patch:Partial<ScriptShot>,bible?:ScriptBible|null){
  const next={...s,...patch,id:s.id};
  if(patch.h3Prompt!==undefined)return {...next,manualPrompt:true};
  if(!next.manualPrompt&&Object.keys(patch).some(k=>['location','scale','camera','visual','character','dialogueAudio','transitionNote','recommendedMode'].includes(k)))next.h3Prompt=shotPrompt(next,bible);
  return next;
}

// Keep a short line in one take. For longer lines repeat the speaker cue,
// preferring sentence boundaries to cutting through a word.
function splitDialogue(raw:string, lengths:number[]){
  const result=lengths.map(()=>[] as string[]);
  const capacity=lengths.map(n=>n*5);
  let take=0;
  for(const line of raw.split(/\n|[；;](?=[^：:；;]{1,12}[：:])/)){
    const [,cue='',body='']=line.match(/^([^：:]{1,20}[：:])?(.*)$/u)||[];
    const chars=Array.from(body);
    while(chars.length){
      const last=take===lengths.length-1;
      const available=capacity[take];
      if(!last&&available<chars.length&&chars.length<=capacity[take+1]){
        take++;continue;
      }
      let n=last?chars.length:Math.min(available,chars.length);
      if(n<chars.length){
        for(let end=n-1;end>=Math.floor(n/2);end--){
          if(/[。！？；，、,.!?]/u.test(chars[end])){n=end+1;break}
        }
      }
      if(n>0)result[take].push(cue+chars.splice(0,n).join(''));
      capacity[take]-=n;
      if(!last&&(chars.length||!capacity[take]))take++;
    }
  }
  return result.map(lines=>lines.join('\n'));
}

export function splitForModel(shots:ScriptShot[],ceiling:number|((s:ScriptShot)=>number),bible?:ScriptBible|null){
  return shots.flatMap(s=>{
    const max=typeof ceiling==='number'?ceiling:ceiling(s);
    if(s.duration<=max)return [s];
    const count=Math.ceil(s.duration/max);
    const lengths=Array.from({length:count},(_,i)=>Math.floor((i+1)*s.duration/count)-Math.floor(i*s.duration/count));
    const audio=splitDialogue(s.dialogueAudio||'',lengths);
    return lengths.map((dur,i)=>{
      const part:ScriptShot={...s,id:i?crypto.randomUUID():s.id,arc:s.arc+' · '+(i+1)+'/'+count,duration:dur,
        dialogueAudio:audio[i],
        transitionNote:i?'接上一镜动作与光线':s.transitionNote,manualPrompt:false,repairNeeded:true};
      return {...part,h3Prompt:shotPrompt(part,bible)};
    });
  }).map((s,i)=>({...s,shotNumber:i+1}));
}

export function voiceLines(shot:ScriptShot){
  const raw=shot.dialogueAudio||'';
  return raw.split(/\n|[；;](?=[^：:；;]{1,12}[：:])/).flatMap(line=>{
    const m=line.trim().match(/^([^:：]{1,20})[：:]\s*(.*)$/);
    const actor=(m?.[1]||'旁白').replace(/[（(].*?[）)]/g,'').trim();
    if(/^(环境|音效|声音|拟音|配乐|音乐|背景|氛围|BGM|SFX|画面|动作)/i.test(actor))return [];
    if(!m&&/环境声|底噪|氛围音|拟音|环境音|自然对白|配乐|无对白|^N\/A$/.test(line))return [];
    const text=(m?.[2]??line).replace(/^[“「"]|[”」"]$/g,'').trim();
    return text?[{actor,text}]:[];
  });
}

export function sourceScript(nodes:CanvasNode[],editor:CanvasNode,edges:{sourceId:string;targetId:string}[]){
  const candidates=nodes.filter(n=>n.scriptData?.shots.length);
  const linked=edges.filter(e=>e.targetId===editor.id).map(e=>nodes.find(n=>n.id===e.sourceId)?.shotLink?.script||e.sourceId);
  if(editor.scriptOwner)return candidates.find(n=>n.id===editor.scriptOwner);
  const connected=candidates.filter(n=>linked.includes(n.id));
  if(connected.length)return connected.length===1?connected[0]:undefined;
  return candidates.length===1?candidates[0]:undefined;
}
