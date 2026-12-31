import fs from 'node:fs';
import path from 'node:path';

const writer='storyboard_cinematic_screenwriter';

// Keep the original material local and fit the selected guidance into the existing 3200-character slot.
function references(skill,request){
  const subject=[request.message,request.story].join('\n');
  const genre=/CG|三维/.test(subject)?2:/日漫|动画|动漫/.test(subject)?1:/喜剧|搞笑/.test(subject)?3:/动作戏|武打|追逐/.test(subject)?5:4;
  const parts=[['story-structure-pacing',2],['character-status-psychology',3],['dialogue-prosody-subtext',1],['blocking-acting-sync',0],['genre-medium-playbooks',genre]];
  return parts.map(([name,num])=>{
    try{
      const raw=fs.readFileSync(path.join(path.dirname(skill.filePath),'references',name+'.md'),'utf8');
      const section=raw.split(/^## /m).find(p=>p.startsWith(num+'.'));
      if(!section)return '';
      const lines=section.split(/\r?\n/).map(line=>line.replace(/[*#]/g,'').trim());
      return lines.filter(l=>l.length>15&&!l.startsWith('|')).slice(0,3).join(' ').slice(0,300);
    }catch{return ''}
  }).filter(Boolean).join('\n');
}

export function directStoryboard(skill,request={}){
  const rules=[];
  if(request.h3Context===true)rules.push('同场景连续片段按 h3_context 设计。地点名完全一致，transitionNote 写明上一段结束姿势、人物方位、视线、运动方向与声音。本段从正在发生的动作继续，避免重演上一段。换场、闪回、跨时和动作跳跃在 transitionNote 明确标注转场，重新建立画面。续接由工作台接线，JSON 的 recommendedMode 仍使用既有选项。');
  if(request.h3MultiShot===true)rules.push('每段 5 秒起优先在同一条 h3Prompt 内写 [Shot 1] 和 [Shot 2]。在第二个标记后写清硬切到哪一景别及人物反应或动作落点，沿用轴线，环境音连贯，避免重复对白。短动作和一镜到底保留单镜，禁止段内换场。');
  if(!rules.length&&skill?.id!==writer)return skill;
  return {...(skill||{id:'h3_direction',name:'H3 分镜调度'}),body:[...rules,skill?.body||skill?.description,
    skill?.id===writer?references(skill,request):''].filter(Boolean).join('\n')};
}
