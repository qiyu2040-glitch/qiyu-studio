// Scene headings are metadata. Keep quoted dialogue with the speaker across punctuation.
const heading = /^(?:场景|地点|第[一二三四五六七八九十百\d]+场|场次\s*\d+)\s*[:：、.．\- ]\s*(.+)$|^((?:INT\.|EXT\.|内景|外景)\s+.+)$/i;
const dialogue = /^([\u3400-\u9fffA-Za-z·]{1,12})(?:[（(][^）)]*[）)])?[：:]/;
export function storyUnits(text) {
  let scene='';
  const units=[];
  for(const raw of text.split(/\r?\n/)){
    const line=raw.trim();
    if(!line)continue;
    const h=line.match(heading);
    if(h){scene=(h[1]||h[2]).trim();continue}
    const segments=dialogue.test(line)||/[“「"]/.test(line)?[line]:line.split(/(?<=[。！？!?])/);
    for(const s of segments){
      if(s.trim())units.push({scene,text:s.trim()});
    }
  }
  return units.length?units:[{scene,text:text.trim()}]
}

export function timedBeats(units,count,seconds){
  const groups=[];
  for(let i=0;i<count;i++){
    const start=Math.floor(i*units.length/count);
    const end=Math.floor((i+1)*units.length/count);
    const unit=units[start];
    const repeat=i>0&&Math.floor((i-1)*units.length/count)===start;
    const slice=units.slice(start,Math.max(end,start+1));
    const lines=slice.map(u=>u.text);
    const voices=lines.filter(t=>dialogue.test(t));
    const spoken=voices.filter(t=>! /^(旁白|音效|时间|画面|环境音)[：:]/.test(t));
    const action=lines.filter(t=>!dialogue.test(t)||t.startsWith('画面：')).join(' ');
    const location=[...new Set(slice.map(u=>u.scene).filter(Boolean))].join(' → ');
    const cut=i===0||location!==groups[i-1].location;
    const who=spoken[0]?.match(dialogue)?.[1];
    const reaction=repeat&&voices.length;
    const visual=reaction?(who?who+'说完后停顿，视线保持原方向，焦点停在面部细微变化':'沿用前镜构图，环境声自然衰减'):
      repeat?'延续上一镜的动作结果，焦点转向'+unit.text.slice(0,32)+'所留下的细节，机位保持稳定':
      action;
    groups.push({location,cut,visual,beat:lines.join(' '),reaction,spoken:spoken.length>0,
      audio:repeat?'':voices.join('\n'), weight:Math.max(1,repeat?1:voices.join('').length/8)});
  }
  // Allocate whole seconds to the most constrained dialogue first, stable in script order.
  let remaining=Math.max(0,Math.min(count*15,Math.round(seconds))-count*3);
  groups.forEach(g=>{g.duration=3});
  while(remaining-->0){
    let best;
    for(const g of groups)if(g.duration<15&&(!best||g.weight/g.duration>best.weight/best.duration))best=g;
    if(!best)break;
    best.duration++;
  }
  return groups;
}
