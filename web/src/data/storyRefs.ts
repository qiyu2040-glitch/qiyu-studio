import type { CanvasEdge, CanvasNode, CharacterItem, ScriptBible, ScriptShot } from '../types/canvas';

export type StoryAnchor = {
  kind: 'character'|'scene';
  name: string;
  slot?: number;
  prompt: string;
  url?: string;
};

export const storyKey = (text?:string) => (text || '').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
export function actorAlias(name:string){return storyKey(name.split(/\s+[·•]\s*/)[0])}
export function displayLens(name:string){
  return name?.replace(/^([\u3400-\u9fff]+) (?:Establishing|Wide|Medium(?: Close-Up)?|Close-Up|Tracking|Slow Push-In|Lateral Tracking|Low-Angle Hero|Orbit 45°|Handheld Subtle|Slow Pull-Out)$/,'$1')||'';
}
export function examplePortrait(name:string,library:CharacterItem[]){
 const matches=library.filter(c=>storyKey(c.name)===storyKey(name)||actorAlias(c.name)===storyKey(name));
 if(matches.length!==1)return;
 const id=matches[0].id;
 return id==='char-lin'?'/plaza/linxia-courier.png':id==='char-chen'?'/plaza/char-chen.webp':undefined;
}
const empty = /^(?:无|无角色|无人物|无人(?:物|出镜)?|空镜(?:头)?|纯场景|纯环境|无人空镜|旁白|无场景|未指定|未设置|无出场角色|none|n\/a|[-—]+)(?:\s*[（(][^()（）]*[）)])?$/i;
const picture = /<Picture\s*(\d+)>/gi;
const clean = (s?:string) => (s||'').replace(picture,'').trim();
const describe = (...parts:(string|undefined)[]) => parts.filter(Boolean).join('，');

export function planStoryRefs(shots: ScriptShot[], bible: ScriptBible|null, library: CharacterItem[]) {
  const cast = new Map<string,StoryAnchor>();
  const places = new Map<string,StoryAnchor>();
  const slots = new Map<number,StoryAnchor>();
  const style = describe(bible?.visualStyle,bible?.colorPalette);
  const addCast = (raw:string, preferred?:number, prompt?:string, url?:string, appearance?:string) => {
    const name = clean(raw), key = storyKey(name);
    if (!key || empty.test(key)) return;
    if (cast.has(key)) return cast.get(key);
    const exact=library.filter(c=>storyKey(c.name)===key);
    const candidates=exact.length?exact:library.filter(c=>actorAlias(c.name)===key);
    const item=candidates.length===1?candidates[0]:undefined;
    let slot = Number(preferred);
    if (!Number.isSafeInteger(slot) || slot < 1 || slots.has(slot)) {
      slot = 1;
      while(slots.has(slot)) slot++;
    }
    const entry:StoryAnchor={kind:'character', name, slot, url:url||item?.imageUrl,
      prompt:prompt?.trim()||item?.prompt||describe(name,appearance,'单人角色定妆照，清晰呈现五官、发型与服装细节，干净背景',style)};
    cast.set(key,entry);
    slots.set(slot,entry);
    return entry;
  };
  const addPlace = (raw?:string, lighting?:string, atmosphere?:string, url?:string) => {
    const name = clean(raw), key = storyKey(name);
    if (!key || empty.test(key)) return;
    if (places.has(key)) return places.get(key);
    const entry:StoryAnchor={kind:'scene', name, url,
      prompt:describe(name,'场景空镜，广角全景，清晰呈现空间布局、环境材质与远近层次',lighting,atmosphere,style,'无人，无文字，无水印')};
    places.set(key,entry);
    return entry;
  };
  for (const c of bible?.characters||[]) addCast(c.name,c.slot,c.anchorPrompt,c.referenceUrl,c.appearanceLock);
  for (const l of bible?.locations||[]) addPlace(l.name,l.lighting,l.atmosphere,l.referenceUrl);

  const byShot = shots.map(shot=>{
    const people = new Set<StoryAnchor>();
    const field = clean(shot.character);
    const scene = addPlace(shot.location);
    if (!empty.test(storyKey(field))) {
      const tags = [shot.character,shot.h3Prompt].join(' ');
      for (const match of tags.matchAll(picture)) {
        const entry = slots.get(Number(match[1]));
        if (entry) people.add(entry);
      }
      // Use full names first so a short name cannot steal another actor's close-up.
      const names=cast.has(storyKey(field))?[field]:field.split(/[、，,;；\/&＆+|\n]|(?:\s+and\s+)/i).flatMap(part=>{
        if(cast.has(storyKey(part)))return [part];
        const pair=part.split(/\s*[和与及]\s*/);
        return pair.every(name=>name.trim().length>=2||cast.has(storyKey(name)))?pair:[part];
      });
      for (const part of names) {
        const key=storyKey(part);
        if(!key || empty.test(key))continue;
        const exact=cast.get(key);
        if(exact){people.add(exact);continue;}
        const aliases=[...cast.values()].filter(c=>actorAlias(c.name)===key);
        if(aliases.length===1){people.add(aliases[0]);continue;}
        const matches=[...cast.entries()].filter(([k])=>key.includes(k)).sort(([a],[b])=>b.length-a.length);
        let rest=key;
        for(const [k,entry] of matches){
          if(!rest.includes(k))continue;
          people.add(entry);
          rest=rest.split(k).join(' ');
        }
        if(matches.length)continue;
        if(key==='主角'&&people.size)continue;
        if(key==='主角'&&slots.has(1)){people.add(slots.get(1)!);continue;}
        const entry=addCast(part);
        if(entry)people.add(entry);
      }
    }
    return scene ? [...people,scene] : [...people];
  });
  return {cast:[...cast.values()],places:[...places.values()],byShot};
}

export function allowH3(preset?:string){return !preset||preset.startsWith('h3-')}

export function shotInputMode(shot:ScriptShot, prev:ScriptShot|undefined, refs:StoryAnchor[],enableContext=false){
  const requested=shot.recommendedMode || (prev?'i2v':'ref2va');
  const samePlace=prev&&(!shot.location||!prev.location||storyKey(shot.location)===storyKey(prev.location));
  // Never carry the previous room, a flashback or an actor into a new establishing shot.
  const scene=storyKey(shot.location);
  const newSetup=enableContext&&(!prev||!scene||empty.test(scene)||scene!==storyKey(prev.location)
    ||/(?:跳切|转场|闪回|切回|时间跳跃|另起|重新建立|次日|多年后)/.test(shot.transitionNote||'')
    ||(empty.test(storyKey(shot.character))&&!empty.test(storyKey(prev.character))));
  const context=!!(enableContext&&!newSetup&&prev&&!shot.still&&shot.duration<=14&&prev.duration>=1);
  const continuing=!!(!newSetup&&!context&&!shot.still&&samePlace&&(requested==='flf2v'||requested==='i2v'&&(!refs.length||shot.transitionNote?.trim())));
  const mode:ScriptShot['recommendedMode']=shot.still?'i2v':continuing?requested:refs.length?'ref2va':'t2v';
  return {mode,context,continuing,frameDriven:!!shot.still||continuing};
}

// Only add a second setup to an unedited single take. Keep sound and dialogue in their own sections.
export function hardCutPrompt(shot:ScriptShot,enabled:boolean){
  const raw=shot.h3Prompt||'';
  if(!enabled||shot.manualPrompt||shot.duration<5||!raw.trim()||
    /\[Shot\s*[2-9]\]|一镜到底|长镜头不切|连续长镜头|不切镜|single take|one take|硬切/i.test([raw,shot.camera,shot.visual].join(' ')))return raw;
  const index=raw.search(/^\s*(?:overall_soundscape|non_diegetic_music):/im);
  let first=(index<0?raw:raw.slice(0,index)).trimEnd();
  if(!/\[Shot\s*1\]/i.test(first))first=first.replace(/^(integrated_multimodal_description:\s*)?/i,'$1[Shot 1] ');
  const detail=/特写|近景/.test(shot.scale)?'同轴中景，交代主体与周围空间的关系':
    /空镜|无人/.test(shot.character)?'场景局部特写，延续原有光影变化':'同轴近景，跟随上一动作的落点与细节变化';
  return [first,'[Shot 2] 段落中点硬切至'+detail+'。保持主体位置、运动方向和光线连贯，现场声连续。',
    index<0?'':raw.slice(index).trimStart()].filter(Boolean).join('\n');
}

// Explicit frame-driven shots keep their start frame. Reference mode can reuse
// the linked artwork without treating the previous video as an extra picture.
export function storyboardInput(edge: CanvasEdge, target?:CanvasNode) {
  if(edge.storyLink==='h3_context')return !!target&&allowH3(target.modelPreset)&&['t2v','ref2va'].includes(target.videoMode||'');
  if(edge.storyLink==='guide')return target?.videoMode==='ref2va';
  if(edge.storyLink==='continuation')return target?.videoMode!=='ref2va';
  return true;
}
