// Run with Node 24. Isolated, no project writes or remote calls.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {SkillManager} from '../src/skillManager.js';
import {directStoryboard} from '../src/storyDirection.js';
import {breakdownScript} from '../src/scriptEngine.js';
import {localVlm} from '../src/localVlmService.js';
import {planStoryRefs} from '../../web/src/data/storyRefs.ts';
import {castOptions,manualDraft,mergeDraft,restoreCast,selectedBible,textBible,withAnchors} from '../../web/src/data/shotDraft.ts';

global.fetch=async()=>{throw Error('offline test')};
localVlm.chatText=async()=>null;
const library=[{name:'小林',description:'白衬衣',imageUrl:'/local/lin.png'},{name:'林夏 · 信使',imageUrl:'/local/xia.png'}];
const empty=selectedBible(null,[],'');
const manual=manualDraft('4s @小林 #车站 放下行李 | 小林：我到了。\n#车站 列车进站。',5,15,empty,120,library);
assert.deepEqual(manual.shots.map(s=>s.duration),[4,5]);
assert.equal(manual.shots[0].dialogueAudio,'小林：我到了。');
assert.equal(manual.bible.characters[0].referenceUrl,library[0].imageUrl);
assert.deepEqual(planStoryRefs(manual.shots,manual.bible,library).byShot.map(a=>a.map(r=>r.name)),[['小林','车站'],['车站']]);
assert.equal(empty.characters.length,0);
const both=manualDraft('3秒 @【林夏 · 信使】 @小林 #车站 两人握手。',5,15,manual.bible,118,library);
assert.match(both.shots[0].h3Prompt,/<Picture 2> 林夏 · 信使/);
assert.equal(both.bible.characters.length,2);
const json=manualDraft('{"shots":[{"shotType":"特写","durationSec":4,"sceneDescription":"门","characterAction":"敲门","dialogue":"在吗","videoPrompt":"不改动"}]}',5,15,empty,120,[]);
assert.equal(json.shots[0].h3Prompt,'不改动');
assert.equal(json.shots[0].manualPrompt,true);
assert.equal(json.shots[0].visual,'门。敲门');
assert.equal(json.shots[0].scale,'特写');
assert.equal(manualDraft('[{"画面":"天空","时长":"30秒"}]',5,45,empty,120,[]).shots[0].duration,30);
for(const bad of ['','0s 动作','16秒 动作','4s #家 #车站 望向窗外','[]','{"shots": [null]}','{"分镜":[{}]}','{"shots":']){
  assert.throws(()=>manualDraft(bad,5,15,empty,120,[]),bad);
}
assert.throws(()=>manualDraft('灯亮\n灯灭',5,15,empty,1,[]));
console.log('PASS manual Chinese, multiword and scene mentions, dialogue, JSON, limits, reference planning');

const original=JSON.stringify(manual);
const candidate=castOptions(manual.bible,library).reverse();
const chosen=selectedBible(manual.bible,candidate,'车站');
chosen.characters[0].variants=[{label:'造型',url:'/local/another.png'}];
chosen.locations[0]={...chosen.locations[0],referenceUrl:'/local/room.png'};
const text=textBible(chosen);
assert.ok(!JSON.stringify(text).includes('/local/'));
assert.throws(()=>restoreCast({...text,characters:[{name:'陌生人'}]},chosen));
const restored=restoreCast(text,chosen);
assert.equal(restored.characters[0].variants[0].url,'/local/another.png');
const inc={bible:restored,source:'短故事',shots:[{character:'<Picture 1> 林夏 · 信使',h3Prompt:'<Picture 1> <Picture 2> <Picture 1>'}]};
const merged=mergeDraft(manual.bible,manual.shots,inc,library);
assert.equal(merged.shots[0].h3Prompt,'<Picture 2> <Picture 1> <Picture 2>');
assert.equal(merged.shots[0].character,'<Picture 2> 林夏 · 信使');
assert.equal(merged.bible.characters[1].referenceUrl,library[1].imageUrl);
assert.equal(JSON.stringify(manual),original);
assert.throws(()=>mergeDraft(manual.bible,manual.shots,{...inc,shots:[{h3Prompt:'<Picture 9>'}]},library),/未分配/);
assert.equal(mergeDraft(empty,[],{...inc,bible:{...restored,visualStyle:'水墨'}},library).bible.visualStyle,'水墨');
const overlapping=manualDraft('3s @小林 #家 放下行李。\n4s @小林子 #家 望向窗外。',5,15,manual.bible,118,[...library,{name:'小林子',imageUrl:'/local/friend.png'}]);
assert.match(overlapping.shots[1].h3Prompt,/<Picture 2> 小林子/);
const old=withAnchors(null,manual.shots,library);
assert.equal(old.characters[0].slot,1);
assert.equal(mergeDraft(old,manual.shots,inc,library).bible.characters[1].slot,2);
console.log('PASS append, immutable existing shots, stable slot remapping, local-only picture URLs');

const skill=new SkillManager(fileURLToPath(new URL('../../skills/',import.meta.url))).listSkills().find(s=>s.id==='storyboard_director_continuity');
assert.ok(skill?.targets.includes('storyboard'));
const director=directStoryboard(skill,{h3Context:true,h3MultiShot:true});
for(const pattern of [/道具/,/h3_context/,/\[Shot 2\]/])assert.match(director.body,pattern);
const options={story:'林夏 · 信使、小林在车站。小林收起车票。',castOnly:true,inputMode:'idea',bible:text,
  characters:[...library,{name:'林夏',description:'不应出场'}],targetDurationSec:10,shotCount:2,maxSeconds:5,storyboardSkill:director};
const board=await breakdownScript(options);
assert.equal(board.usedFallback,true);
assert.equal(board.shots.length,2);
assert.equal(board.skillUsed.id,skill.id);
assert.equal(board.totalDurationSec,10);
assert.deepEqual(board.bible.characters.map(c=>c.name),candidate.map(c=>c.name));
assert.equal(board.shots[0].location,'车站');
assert.ok(board.shots.some(s=>s.character.includes('林夏 · 信使')));
const sample=await breakdownScript({...options,story:'场景：旧车站\n林夏 · 信使、小林'});
assert.match(sample.fallbackReason,/旧信/);
assert.ok(sample.shots.every(s=>s.location==='旧车站'));
assert.match(sample.shots[0].visual,/旧信/);
await assert.rejects(breakdownScript({...options,bible:empty}),/角色/);
console.log('PASS director template, existing H3 switches, isolated cast order, real offline engine');

let captured;
localVlm.chatText=async(system,user)=>{
  captured={system,user};
  return {provider:'fixture',text:JSON.stringify({bible:text,shots:board.shots})};
};
const generated=await breakdownScript(options);
assert.equal(generated.usedFallback,false);
assert.match(captured.system,/道具/);
assert.match(captured.system,/h3_context/);
assert.doesNotMatch(captured.user,/不应出场|\/local\//);
assert.match(captured.user,/<Picture 1> 林夏 · 信使/);
assert.match(captured.user,/<Picture 2> 小林/);
console.log('PASS simulated writer JSON, prompt rules, role scope and reference order');

// Regression: 6-line & single-paragraph pasted story with quoted dialogue, short-name vs full-name alias, and per-shot ref mapping
const noviceLines='雨夜，旧车站。\n林夏身穿红色雨衣，跑进候车厅。\n小满坐在长椅上，低头看表。\n林夏停在小满面前，递给她一张蓝色车票。\n小满接过车票，轻声说：“你终于来了。”\n远处列车驶来，两人一起走向站台。';
const novicePara=noviceLines.replace(/\n/g,'');
localVlm.chatText=async()=>null;
for(const [label,textStory] of [['lines',noviceLines],['paragraph',novicePara]]){
  const res=await breakdownScript({story:textStory,shotCount:6,targetDurationSec:30,maxSeconds:15,inputMode:'script'});
  assert.equal(res.shots.length,6,label+' shot count');
  assert.equal(new Set(res.shots.map(s=>s.visual)).size,6,label+' distinct visuals');
  assert.equal(res.shots[0].character,'',label+' shot 1 establishing empty cast');
  assert.equal(res.shots[0].location,'旧车站',label+' shot 1 location');
  assert.match(res.shots[4].visual,/小满接过车票/,label+' shot 5 action');
  assert.equal(res.shots[4].dialogueAudio,'小满：你终于来了。',label+' shot 5 dialogue');
  assert.equal(res.shots[5].character,'林夏、小满',label+' shot 6 pair resolution');
  assert.ok(res.shots.every(s=>Number.isInteger(s.sourceLine)&&s.sourceLine>=1),label+' sourceLine populated');
  const refs=planStoryRefs(res.shots,res.bible,[{id:'char-lin',name:'林夏 · 赛博信使',imageUrl:'/local/linxia.png'}]);
  assert.deepEqual(refs.byShot.map(a=>a.map(r=>r.name)),[
    ['旧车站'],
    ['林夏','旧车站'],
    ['小满','旧车站'],
    ['林夏','小满','旧车站'],
    ['小满','旧车站'],
    ['林夏','小满','旧车站'],
  ],label+' per-shot ref anchors');
  assert.equal(refs.cast[0].url,'/local/linxia.png',label+' unique short-name alias reuses library portrait');
}

// Regression: Entry 2 castOnly with full name '林夏 · 赛博信使' + '小满' and short-name pasted story + blank place
const cyberLib=[{id:'char-lin',name:'林夏 · 赛博信使',description:'红雨衣',imageUrl:'/local/linxia.png'}];
const cyberChosen=selectedBible(null,[
  {slot:1,name:'林夏 · 赛博信使',appearanceLock:'红雨衣',anchorPrompt:'林夏定妆',referenceUrl:'/local/linxia.png'},
  {slot:2,name:'小满',appearanceLock:'',anchorPrompt:'小满定妆'},
],'');
const castRes=await breakdownScript({castOnly:true,inputMode:'idea',story:noviceLines,shotCount:6,targetDurationSec:30,maxSeconds:15,bible:textBible(cyberChosen),storyboardSkill:director});
assert.equal(castRes.shots.length,6);
assert.equal(castRes.shots[0].character,'');
assert.equal(castRes.shots[1].character,'林夏 · 赛博信使');
assert.equal(castRes.shots[3].character,'林夏 · 赛博信使、小满');
assert.equal(castRes.shots[4].dialogueAudio,'小满：你终于来了。');
assert.equal(castRes.shots[5].character,'林夏 · 赛博信使、小满');
assert.ok(castRes.bible.locations.some(l=>l.name==='旧车站'),'castOnly preserves detected location in bible');
const castMerged=mergeDraft(empty,[],{shots:castRes.shots,source:noviceLines,bible:restoreCast(castRes.bible,cyberChosen)},cyberLib);
assert.equal(castMerged.bible.characters[0].referenceUrl,'/local/linxia.png');
assert.ok(castMerged.bible.locations.some(l=>l.name==='旧车站'));

// Regression: Entry 3 manualDraft card scale/camera & unique short-name alias match
const cardsJson=JSON.stringify([
  {duration:'4',character:'林夏',location:'旧车站',scale:'特写',camera:'缓慢推近',visual:'林夏抬眼看向雨幕',dialogueAudio:'林夏：车快到了。'},
  {duration:'6',character:'林夏、小满',location:'旧车站',scale:'双人中景',camera:'横移',visual:'两人并肩走向站台',dialogueAudio:''},
]);
const manualCards=manualDraft(cardsJson,5,15,empty,120,cyberLib);
assert.equal(manualCards.shots[0].scale,'特写');
assert.equal(manualCards.shots[0].camera,'缓慢推近');
assert.equal(manualCards.bible.characters[0].name,'林夏 · 赛博信使');
assert.equal(manualCards.bible.characters[0].referenceUrl,'/local/linxia.png');
assert.match(manualCards.shots[0].h3Prompt,/<Picture 1> 林夏 · 赛博信使/);
assert.deepEqual(planStoryRefs(manualCards.shots,manualCards.bible,cyberLib).byShot.map(a=>a.map(r=>r.name)),[
  ['林夏 · 赛博信使','旧车站'],
  ['林夏 · 赛博信使','小满','旧车站'],
]);
console.log('PASS novice 6-line & paragraph dialogue split, alias matching, castOnly location, and card scale/camera');
