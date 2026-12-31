const heading=/^(?:场景|地点|第[一二三四五六七八九十百\d]+场|场次\s*\d+)\s*[:：、.．\- ]\s*(.+)$|^((?:INT\.|EXT\.|内景|外景)\s+.+)$/i;
const dialogue=/^([\u3400-\u9fffA-Za-z·]{1,12})(?:[（(][^）)]*[）)])?[：:]/;
const labels=/^(?:画面|动作|音效|声音|时间|环境音|旁白|口播|字幕|配乐|产品|产品名|品牌|卖点|功能|特点|镜头|场景|地点|道具|文案|说明|人物|角色|标题|解说|转场|台词|时长|运镜|景别|广告语|背景音乐|拍摄要求|描述|风格|BGM|VO)$/i;
export function speaker(text) {
 const name=text.trim().match(dialogue)?.[1];
 return name&&!labels.test(name)?name:'';
}
// Keep dialogue punctuation inside the quote and retain original lines for source highlighting.
const cue=/^(旁白|口播|音效|声音|环境音|配乐|解说|台词|对白|VO|BGM)[：:]/i;
const said=/(?:轻声|低声|小声|笑着|大声|缓缓|冷冷)?(?:说道|问道|答道|喊道|说|问|答|喊|回应|回答|低语)[：:，,]?$/;
const subject=/^(父亲|母亲|爸爸|妈妈|女儿|儿子|男孩|女孩|爷爷|奶奶|司机|店员|老师|医生|护士|警察|姐姐|哥哥|妹妹|弟弟|纸片小狐狸|小狐狸|[小阿老][\u4e00-\u9fa5]|[林沈陈王李张刘赵周吴孙黄何萧顾叶徐朱高苏杨唐陆秦许江谢陆方夏白宋温季安傅余郑程韩肖许罗段齐贺黎姜乔孟袁周马胡钟周楚柳洛方莫钟钱杜向袁魏燕尹丁][\u4e00-\u9fa5]{1,2}?)(?=把|将|在|走|拿|从|望|看|推|抬|拉|低|捡|放|站|说|转|坐|接|穿|端|伸|轻|慢|跑|递|身|停|回|匆|赶|翻|冲|攥|凝|握|问|答|笑|向|正|一把|突然|盯|举|抱|开口|戴|摘|夹|听|敲|打|开|关|提|拎|撑|写|画|摸|拍|倒|喝|吃|背|追|飞|跃|跳|闪|躲|拔|挥|挡|沉默|点头|摇头|叹|哭|面前|旁边|的手|和|与|[：:])/;
function likelyName(s){
 const n=s.match(subject)?.[1];
 if(n==='小雨' && /^小雨(?:站在|回头|走进|走向|站起|递给|接过|转身|挥手|点头|开口|笑|说|问|答|坐|伸手|拿起|跑进)/.test(s))return n;
 return n&&!/^(?:小雨|小时|小巷|小镇|小路|小屋|小店|老街|老旧|老车站|高楼|白天|白光|白色|黄昏|黄色|马路|向前|向后|向左|向右|夏天|夏日|安静|远处|时间|周围|林间|林中|叶子|钟声|温暖|手机|声音|灯光)$/.test(n)?n:'';
}
function sentences(line){
 if(cue.test(line)||(/^[^，。！？]{1,12}[：:]/.test(line)&&!/[“「『"]/.test(line)))return [line];
 const pairs={'“':'”','「':'」','『':'』','"':'"'};
 const pieces=[],stack=[];
 let start=0;
 for(let i=0;i<line.length;i++){
   const c=line[i],close=stack.length&&c===stack.at(-1);
   if(close)stack.pop();
   else if(pairs[c]&&line.includes(pairs[c],i+1))stack.push(pairs[c]);
   if(!stack.length&&(/[。！？!?；;]/.test(c)||close&&/[。！？!?]/.test(line[i-1]))&&
      !/[，,。！？!?；;]/.test(line[i+1]||'')){
     pieces.push(line.slice(start,i+1)); start=i+1;
   }
 }
 if(start<line.length)pieces.push(line.slice(start));
 return pieces;
}
function sceneLead(text){
 return text.match(/^(?:(?:雨夜|深夜|夜晚|夜里|夜幕|黄昏|傍晚|清晨|黎明|午后|白天|次日|雨中|清早|夜|日)(?:的|[，,、· ]*)?)?([\u4e00-\u9fa5]{0,5}?(?:车站|候车厅|火车站|站台|天台|屋顶|教室|咖啡馆|办公室|小巷|街道|客厅|房间|机场|码头|医院|书店|便利店|卧室|酒吧|公园|海边|厨房|餐厅|灯塔|车厢|修表铺|工坊|画室|茶馆|酒馆|小店|阁楼|庭院|走廊|阳台|广场|森林))(?=[，,。；：、]|即将|$)/)?.[1]||'';
}
export function storyUnits(text) {
 let scene='', lineNo=0,explicit=false;
 const units=[];
 for(const raw of text.split(/\r?\n/)){
  lineNo++;
  const line=raw.trim();
  if(!line)continue;
  const h=line.match(heading);
  if(h){scene=(h[1]||h[2]).trim();explicit=true;continue}
  for(const part of sentences(line)){
    const value=part.trim();
    if(!value)continue;
    if(!explicit)scene=sceneLead(value)||scene;
    units.push({scene,text:value,lineNo});
  }
 }
 return units.length?units:[{scene,text:text.trim(),lineNo:1}];
}
function readBeat(line){
 if(cue.test(line))return {action:'',voice:line,who:''};
 const quoted=line.match(/^(.{0,120}?)[“「『"](.+?)[”」』"]([。！？!?]?)$/u);
 if(quoted){
   const lead=quoted[1].trim(),before=lead.replace(said,'').replace(/[，,：:]\s*$/,'');
   if(!lead||said.test(lead)||/[：:]$/.test(lead)){
     const who=likelyName(lead)||speaker(lead)||(/^[\u4e00-\u9fa5]{2,3}$/.test(before)?before:'');
     return {action:before===who?'':before,voice:(who||'对白')+'：'+quoted[2],who};
   }
 }
 const name=speaker(line);
 if(name&&!/[，,]/.test(name)&&!said.test(name))return {action:'',voice:line,who:name};
 return {action:line,voice:'',who:''};
}
export function shortName(name){return String(name||'').split(/\s+[·•]\s*/)[0].trim()}
export function castForBeat(text,people){
 let rest=text;
 const present=new Set();
 for(const c of [...people].sort((a,b)=>b.name.length-a.name.length)){
   if(c.name&&rest.includes(c.name)){present.add(c);rest=rest.replaceAll(c.name,' ')}
 }
 for(const c of people){
   const key=shortName(c.name);
   if(key.length>1&&rest.includes(key)&&people.filter(p=>shortName(p.name)===key).length===1)present.add(c);
 }
 return people.filter(c=>present.has(c));
}
export function scenes(units){
 const groups=[];
 for(const u of units){
   if(groups.at(-1)?.[0].scene!==u.scene)groups.push([]);
   groups.at(-1).push(u);
 }
 return groups;
}
export function actors(units){
 const names=new Set();
 for(const {text} of units){
   const {action,who}=readBeat(text);
   if(who)names.add(who);
   for(const part of action.replace(/^(?:画面|动作)[：:]\s*/,'').split(/[，,、；;]/)){
     const n=likelyName(part.trim());
     if(n)names.add(n);
   }
 }
 return [...names];
}
export function allocate(weights,total,min=1,max=Infinity){
 const parts=weights.map(()=>min);
 let left=Math.min(Math.round(total),weights.length*max)-weights.length*min;
 while(left-->0){
   let k=-1;
   for(let i=0;i<weights.length;i++)if(parts[i]<max&&(k<0||weights[i]/parts[i]>weights[k]/parts[k]))k=i;
   if(k<0)break;
   parts[k]++;
 }
 return parts;
}
function uSubject(line){
 return line.match(/^([^，。；：]{1,8}?)(?=走进|进入|进店|进便利店|叼|跑出|冲出)/)?.[1]||'';
}
export function timedBeats(units,count,seconds,limit=15){
 const blocks=scenes(units);
 const sizes=allocate(blocks.map(b=>b.length),count);
 const groups=[];
 blocks.forEach((block,index)=>{
   const size=sizes[index];
   const fragments=block.flatMap(u=>{
     if(size<=block.length||dialogue.test(u.text)||/[“「"]/.test(u.text))return [u];
     const rawPieces=u.text.split(/[，；]|(?<=.)(?=叼|跑了|逃走|跑出|冲出|转身离开)/u).filter(Boolean);
     const pieces=[];
     for(let p=0;p<rawPieces.length;p++){
       const cur=rawPieces[p].trim();
       if(!cur)continue;
       if(/^(?:雨夜|深夜|夜晚|夜里|夜幕|黄昏|傍晚|清晨|黎明|午后|白天|次日|雨中|清早)$/.test(cur)&&p+1<rawPieces.length){
         rawPieces[p+1]=cur+'，'+rawPieces[p+1].trim();
         continue;
       }
       pieces.push(cur);
     }
     return pieces.map(text=>({...u,text,original:u.text}));
   });
   const parts=size>block.length?fragments:block;
   const allocations=parts.length<size?allocate(parts.map(p=>speaker(p.text)?1.6:/声响|响了/.test(p.text) ? 0.5 : 1),size):[];
   const add=(slice,extra)=>{
     const lines=slice.map(u=>u.text),beat=lines.join(' ');
     const parsed=lines.map(readBeat);
     const voices=parsed.map(r=>r.voice).filter(Boolean);
     const who=parsed.map(r=>r.who).find(Boolean);
     const action=parsed.map(r=>r.action).filter(Boolean).map(t=>t.replace(/^(画面|动作)[：:]/,'').replace(/^产品[：:]/,'产品全貌，展示').replace(/^卖点[：:]/,'操作特写，依次展示')).join(' ');
     const previous=groups.at(-1);
     const alternate=previous?.location===slice[0].scene&&previous?.who&&previous.who!==who&&!extra&&!action;
     const soundOnly=/^(?:钟声|铃声|汽笛声|敲门声|雷声|脚步声|电话铃声)(?:响|传来)/.test(beat);
     const subject=uSubject(slice[0].original||beat);
     const object=beat.match(/叼(?:起|走|着|住)?(.+?)[。！？]?$/)?.[1];
     const detail=/跑了|逃走|跑出|冲出|离开/.test(beat)?'固定镜头，停在'+(subject||'主体')+'离开后空出的位置':
       object?'特写，'+object+'随'+(subject||'主体')+'抬头轻轻晃动':
       /拿|握|捡|递|塞进/.test(beat)?'手部特写，焦点从指尖移向手中的物品':
       /走进|进入|进店|进便利店/.test(beat)?'从入口内侧反拍，'+(subject||'主体')+'由远及近，停在门内':
       '固定机位，保留动作结束后的停顿';
     const follow=subject&&/^(?:叼|跑了|逃走|跑出|冲出)/.test(action)?subject+action:action;
     const visual=extra?[
       who?who+'说完后收住目光，镜头停在脸上，留出无声的停顿':detail,
       '从侧面交代主体与周围空间的位置关系','切回全景，停留在现场变化后的空镜'
     ][(extra-1)%3]+(extra>3?'，延续第 '+groups.length+' 镜的构图，逐渐收紧景别':''):soundOnly?'远景交代空间，镜头向声源方向缓慢推近':follow||(who?(alternate?'反打':'切近')+who+'，'+(/低声/.test(beat)?'垂下视线，压低声音':'视线朝向对话对象'):'交代现场环境与光线');
     groups.push({location:slice[0].scene,cut:groups.length===0||previous.location!==slice[0].scene,who,
       sourceText:[...new Set(slice.map(u=>u.original||u.text))].join('\n'),sourceLine:slice[0].lineNo,
       beat,visual,castText:parsed.map(p=>[p.action,p.who].join(' ')).join(' '),reaction:!!extra,spoken:!!who,audio:extra?'':soundOnly?'音效：'+beat:voices.join('\n'),weight:extra?1:Math.max(1,voices.join('').length/8)});
   };
   if(allocations.length)parts.forEach((u,i)=>{for(let k=0;k<allocations[i];k++)add([u],k)});
   else for(let i=0;i<size;i++) add(parts.slice(Math.floor(i*parts.length/size),Math.floor((i+1)*parts.length/size)),0);
 });
 const durations=allocate(groups.map(g=>g.weight),seconds,Math.min(3,limit),limit);
 return groups.map((g,i)=>({...g,duration:durations[i]}));
}
