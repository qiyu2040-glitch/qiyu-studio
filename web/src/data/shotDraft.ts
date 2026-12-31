// JSON field normalization adapted from short-drama-storyboard/shared/prompt.mjs.
// See public/licenses/storyboard.txt for revisions and licenses.
import type { CharacterItem, ScriptBible, ScriptBibleCharacter, ScriptShot } from '../types/canvas';
import { storyKey, actorAlias, planStoryRefs } from './storyRefs.ts';
import { shotPrompt } from './storyboard.ts';

export type Draft = { shots: ScriptShot[]; bible: ScriptBible | null; source: string; provider?: string; usedFallback?: boolean; fallbackReason?: string };

function findActorOption(options: ScriptBibleCharacter[], rawName: string) {
  const key = storyKey(rawName);
  if (!key) return undefined;
  const exact = options.find((c) => storyKey(c.name) === key);
  if (exact) return exact;
  const aliases = options.filter((c) => actorAlias(c.name) === key);
  return aliases.length === 1 ? aliases[0] : undefined;
}

export function castOptions(bible: ScriptBible | null, library: CharacterItem[]) {
  const list = [...(bible?.characters || [])];
  for (const c of library) {
    const existing = list.findIndex(item => storyKey(item.name) === storyKey(c.name));
    if (existing >= 0) {
      if (!list[existing].referenceUrl && c.imageUrl) list[existing] = {...list[existing],referenceUrl:c.imageUrl};
    } else if (c.name.trim()) {
      list.push({ name:c.name, slot:0, appearanceLock:c.description || '', anchorPrompt:c.prompt || '',
        voiceHint:c.voiceHint, referenceUrl:c.imageUrl });
    }
  }
  return list;
}

// Retain all existing slots, including cast inferred from manual shots without a bible.
export function mergeDraft(
  current: ScriptBible | null, existing: ScriptShot[], incoming: Draft, library: CharacterItem[],
): Draft {
  const proposed = incoming.bible;
  const bible = current || proposed;
  if (!bible) return incoming;
  const known = planStoryRefs(existing, current, library);
  const characters = [...(current?.characters || [])];
  const locations = [...(current?.locations || [])];
  const slots = new Map<number,number>();
  const used = new Set(known.cast.map(c=>c.slot));
  let free = 1;
  for (const c of proposed?.characters || []) {
    const saved = characters.find(item => storyKey(item.name) === storyKey(c.name));
    let slot = saved?.slot ?? known.cast.find(a=>storyKey(a.name)===storyKey(c.name))?.slot;
    if (!slot) {
      while (used.has(free)) free++;
      slot = free++;
      used.add(slot);
    }
    if (!saved) characters.push({...c, slot});
    else if(!saved.referenceUrl && c.referenceUrl) characters[characters.indexOf(saved)]={...saved,referenceUrl:c.referenceUrl};
    slots.set(c.slot,slot);
  }
  for (const place of proposed?.locations || []) {
    if (!locations.some(l=>storyKey(l.name)===storyKey(place.name))) locations.push(place);
  }
  for (const s of incoming.shots) {
    const loc = (s.location || '').trim();
    if (loc && !locations.some(l=>storyKey(l.name)===storyKey(loc))) locations.push({name:loc,lighting:'',atmosphere:''});
  }
  const merged = {...bible,characters,locations,
    visualStyle:bible.visualStyle||proposed?.visualStyle||'',
    colorPalette:bible.colorPalette||proposed?.colorPalette||'',
    audioTone:bible.audioTone||proposed?.audioTone||''};
  const remap = (text:string) => text.replace(/<Picture\s*(\d+)>/gi, (_,n)=>{
    if(!slots.has(+n))throw Error('草稿引用了未分配的角色图 '+n+'，已保留原分镜。');
    return '<Picture '+slots.get(+n)+'>';
  });
  const shots = incoming.shots.map(s=>({...s, character:remap(s.character||''), h3Prompt:remap(s.h3Prompt||'')}));
  return {...incoming,shots,bible:merged};
}

export function selectedBible(
  bible: ScriptBible | null, picked: ScriptBibleCharacter[], place:string,
): ScriptBible {
  return {
    visualStyle:bible?.visualStyle || '', colorPalette:bible?.colorPalette || '', audioTone:bible?.audioTone || '',
    characters:picked.map((c,i)=>({...c,slot:i+1})),
    locations: place ? [bible?.locations.find(l=>storyKey(l.name)===storyKey(place)) ||
      {name:place,lighting:'',atmosphere:''}] : [],
  };
}

// Preserve reference assets locally; never send the files or their URLs to the writer.
export function textBible(bible:ScriptBible):ScriptBible {
  return {...bible, characters:bible.characters.map(({referenceUrl,variants,...c})=>c),
    locations:bible.locations.map(({referenceUrl,...l})=>l)};
}

export function restoreCast(result:ScriptBible | null | undefined, selected:ScriptBible) {
  const names = new Set(selected.characters.map(c=>storyKey(c.name)));
  const unknown = result?.characters.filter(c=>!names.has(storyKey(c.name))) || [];
  if (unknown.length) throw Error('返回了未选角色「'+unknown.map(c=>c.name).join('、')+'」，请调整故事或勾选角色。');
  const characters = selected.characters.map(c=>{
    const generated=result?.characters.find(a=>storyKey(a.name)===storyKey(c.name));
    return {...c, slot:generated?.slot || c.slot, appearanceLock:c.appearanceLock || generated?.appearanceLock || '',
      anchorPrompt:c.anchorPrompt || generated?.anchorPrompt || '', voiceHint:c.voiceHint || generated?.voiceHint};
  });
  const used = new Set<number>();
  const returned = new Set(result?.characters.map(c=>storyKey(c.name)));
  const priority = (c:ScriptBibleCharacter)=>Number(returned.has(storyKey(c.name)));
  for (const c of [...characters].sort((a,b)=>priority(b)-priority(a))) {
    if (priority(c) && used.has(c.slot)) throw Error('模型返回了重复的角色编号，请检查角色设定。');
    while(used.has(c.slot)) c.slot++;
    used.add(c.slot);
  }
  const locations = selected.locations.map(l=>{
    const generated=result?.locations.find(a=>storyKey(a.name)===storyKey(l.name));
    return {...l,lighting:l.lighting||generated?.lighting||'',atmosphere:l.atmosphere||generated?.atmosphere||''};
  });
  for(const l of result?.locations||[]) if(!locations.some(a=>storyKey(a.name)===storyKey(l.name))) locations.push(l);
  return {...(result || selected),characters,locations};
}

function pickField(obj:Record<string,unknown>,aliases:string[]) {
  for (const key of aliases) {
    const value=obj[key];
    if (Array.isArray(value) && value.every(v=>typeof v==='string')) return value.join('、');
    if ((typeof value==='string'||typeof value==='number') && String(value).trim()) return String(value).trim();
  }
  return '';
}

function parseJSON(text:string):Record<string,unknown>[] {
  let data;
  try { data = JSON.parse(text); } catch { throw Error('JSON 格式有误，请检查引号和逗号。'); }
  const list = Array.isArray(data) ? data : data?.shots ?? data?.storyboard ?? data?.storyboards ?? data?.分镜 ?? data?.data;
  if (!Array.isArray(list) || !list.length) throw Error('没有找到分镜数组，请粘贴 shots、分镜或数组。');
  return list;
}

function parseLine(line:string) {
  const [description,...voice]=line.split(/[|｜]/);
  const time=description.match(/^\s*(\d+(?:\.\d+)?)\s*(?:秒|s)\s*/i);
  const names=new Set<string>();
  const places=new Set<string>();
  const visual=description.slice(time?.[0].length||0).replace(
    /(^|[\s，、,])([@＠#＃])(?:【([^】]+)】|([^\s，,、。；;：:！？@＠#＃]+))/gu,
    (_,before,marker,quoted,plain)=>{
      const name=String(quoted||plain).trim();
      if (!name) throw Error('请在 @ 或 # 后填写名称。');
      if (/[@＠]/.test(marker)) {names.add(name);return before+name;}
      places.add(name);
      return before;
    }).trim().replace(/ {2,}/g,' ');
  if(places.size>1)throw Error('一镜只写一个 #场景，切换场景请另起一行。');
  return {visual, character:[...names].join('、'), location:[...places][0], dialogue:voice.join('｜'), duration:time?.[1]};
}

export function readShotDraft(text:string, defaultSec:number, maxSec:number, bible:ScriptBible|null, remaining:number) {
  const cleaned=text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i,'$1').trim();
  if (!cleaned) throw Error('请输入镜头。');
  const json=/^(?:\{|\[\s*(?:\{|\]|"|null|$))/.test(cleaned);
  const rows=json ? parseJSON(cleaned) : cleaned.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(rows.length>remaining)throw Error('本次最多可追加 '+remaining+' 镜，请分批整理到其他剧本。');
  return rows.map((raw,i):ScriptShot=>{
    const row=typeof raw==='string' ? parseLine(raw) : raw;
    const at='第 '+(i+1)+' 镜';
    if(!row||typeof row!=='object'||Array.isArray(row))throw Error(at+'格式有误');
    const field=(...keys:string[])=>pickField(row,keys);
    const duration=Number((field('duration','durationSec','时长','秒数')||String(defaultSec)).replace(/\s*(秒|s)$/i,''));
    if(!Number.isInteger(duration)||duration<1||duration>maxSec)throw Error(at+'请设置为 1–'+maxSec+' 整秒。');
    const visual=field('visual','sceneDescription','scene_description','画面描述','画面','场景描述');
    const action=field('characterAction','character_action','人物动作','动作','表演');
    const dialogueAudio=field('dialogueAudio','dialogue','line','台词','台词或旁白','旁白','对白','对白与声音');
    const character=field('character','characters','角色','人物');
    const location=field('location','scene','场景','地点');
    const prompt=field('h3Prompt','videoPrompt','视频提示词');
    const description=[visual,action].filter(Boolean).join('。') || field('imagePrompt','image_prompt','画面提示词','绘图提示词','提示词');
    if(!description&&!prompt&&!dialogueAudio)throw Error(at+'缺少画面或对白。');
    if(!json&&/(?:^|\s)[@＠#＃](?:\s|$|【[^】]*$)/u.test(visual))throw Error(at+'请补全角色或场景名称。');
    const shot:ScriptShot={
      id:crypto.randomUUID(),shotNumber:i+1,duration,character,location,
      scale:field('scale','shotType','shot_type','景别','镜头类型')||'中景',camera:field('camera','运镜')||'固定机位',
      arc:field('arc','节拍')||'手写分镜',transitionNote:field('transitionNote','衔接'),
      visual:description||prompt,dialogueAudio,h3Prompt:prompt,manualPrompt:!!prompt,
      recommendedMode:character||location?'ref2va':'t2v',
    };
    if(!prompt)shot.h3Prompt=shotPrompt(shot,bible);
    return shot;
  });
}

// Give manually named people and places stable anchors, including in a previously empty script.
export function withAnchors(bible:ScriptBible|null, shots:ScriptShot[], library:CharacterItem[]): ScriptBible {
  const base=bible || selectedBible(null,[],'');
  const actors=castOptions(base,library);
  const {cast,places}=planStoryRefs(shots,base,library);
  const characters=base.characters.slice(), locations=base.locations.slice();
  for(const ref of cast) {
    if(characters.some(c=>storyKey(c.name)===storyKey(ref.name)))continue;
    const match=findActorOption(actors, ref.name);
    characters.push({...match,slot:ref.slot!,name:ref.name,appearanceLock:match?.appearanceLock||'',
      anchorPrompt:match?.anchorPrompt||ref.prompt,referenceUrl:ref.url||match?.referenceUrl});
  }
  for(const ref of places) {
    if(!locations.some(l=>storyKey(l.name)===storyKey(ref.name)))locations.push({name:ref.name,lighting:'',atmosphere:''});
  }
  return {...base,characters,locations};
}

export function manualDraft(text:string,seconds:number,limit:number,base:ScriptBible,remaining:number,library:CharacterItem[]):Draft {
  const raw=readShotDraft(text,seconds,limit,base,remaining);
  // Seed explicit names first so an existing short alias cannot steal a longer name.
  const characters=base.characters.slice();
  const slots=new Set(characters.map(c=>c.slot));
  const options=castOptions(base,library);
  for(const shot of raw)for(const name of shot.character.split(/[、，,;；/&＆+|\n]/).map(n=>n.trim())){
    if(!name||name.includes('<Picture')||characters.some(c=>storyKey(c.name)===storyKey(name)||actorAlias(c.name)===storyKey(name))) continue;
    const match=findActorOption(options, name);
    if(!match)continue;
    let slot=1;
    while(slots.has(slot))slot++;
    slots.add(slot);
    characters.push({...match,slot});
  }
  const normalized = raw.map((shot) => {
    if (!shot.character || shot.character.includes('<Picture')) return shot;
    const seen = new Set<string>();
    const resolved = shot.character
      .split(/[、，,;；/&＆+|\n]/)
      .map((n) => n.trim())
      .filter(Boolean)
      .map((name) => findActorOption(characters, name)?.name || name)
      .filter((name) => {
        const key = storyKey(name);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .join('、');
    return resolved && resolved !== shot.character ? { ...shot, character: resolved } : shot;
  });
  const bible=withAnchors({...base,characters},normalized,library);
  const shots=normalized.map(s=>s.manualPrompt?s:{...s,h3Prompt:shotPrompt(s,bible)});
  return {bible,shots,source:''};
}
