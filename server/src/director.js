const refs = text => text.match(/<Picture\s+\d+>/gi) || [];
const chinese = text => /[\u3400-\u9fff]/.test(text);
const falls = /坠|急落|落下|掉落|滑落|俯冲|下沉|砸下|劈下|倾泻|plummet|fall|drop|descend|plunge|dive/i;
const runs = /追|奔|冲出|冲刺|疾驰|飞奔|跑|sprint|chase|dash|rush/i;
const gathers = /凝聚|凝成|凝结|汇聚|汇拢|聚拢|聚集|聚合|成形|成型|集结|化出|化作|coalesc|gather|converg|condens|form/i;
const visualCue = /景|构图|焦|光|机位|镜头|透视|轮廓|画面|视角|特写|跟拍|推镜|拉镜|摇镜|航拍|色调|质感|阴影|逆光|侧光|反光|camera|frame|light|focus|lens|view|shot|cinematic|shadow|depth|glow|track|pan|tilt/i;

export function framePrompt(visual, sound, music='N/A') {
  return ['integrated_multimodal_description:', '[Shot 1] '+visual,
    'overall_soundscape: '+(sound || 'N/A'),'non_diegetic_music: '+music].join('\n');
}

function localDirection(text, video, seconds, audio) {
  if (!chinese(text) || /integrated_multimodal_description:/.test(text)) return text;
  const falling=falls.test(text), moving=runs.test(text);
  const scale= /巨|庞大|巍峨/.test(text) ? '以远景中细小的地平线作尺度参照，主体上端延伸出画框。' : '';
  const action=falling ? '低机位仰视，主体沿画面纵轴向下，近处轮廓锐利，后方留下向上拉长的流痕。' :
    moving ? '侧向构图，运动方向预留空间，焦点锁在主体，近处景物横向拖影。' :
    '主体位于前景焦平面，沿视线方向留出空间，侧光勾出轮廓，远景逐层淡出。';
  const sky=/天|云|苍穹/.test(text);
  const effect=sky && falling ? '云层从中心向两侧翻卷，裂隙透出的冷光照亮下方薄雾。' : '';
  const focus=gathers.test(text)&&falling?'定格在轮廓刚刚凝实、下端穿出云底的瞬间，未聚拢的碎光仍悬在上方。':'';
  const shot=text.replace(/[。！]+$/,'')+'。';
  if(!video)return shot+scale+action+(sky?focus:'')+effect;
  const t=Math.max(1,Math.round(seconds*.4));
  const begin=gathers.test(text)?'散落的微光从四周向中心收拢，外轮廓由虚到实。':'固定机位交代主体位置与周围空间。';
  const end=falling?'主体突然加速下坠，镜头顺势下摇，主体掠出画面下沿，余流仍在扩散。':
    moving?'镜头与主体平行跟移，前景快速掠过，主体逐渐拉开与背景的距离。':'镜头沿视线缓慢推进，焦点落到动作细节，末尾停稳。';
  return framePrompt(shot+scale+'0–'+t+'秒，'+begin+t+'–'+seconds+'秒，'+end+effect,
    audio?(falling?'细密振鸣汇成低频轰响，破空声由远及近，出画后迅速衰减。':'环境底声保持连续，动作发生处同步近场拟音。'):'N/A');
}

export async function direct(options, call, translate=false) {
  const {prompt='',kind='video',modelPreset='',mode='',aspect='',duration=5,nativeAudio=true,
    presets={},activeSkills=[],llmConfig=null,referenceCount=0}=options;
  const text=prompt.trim();
  if(!text)throw Error('请先输入画面或动作');
  const zh=chinese(text.replace(/“[^”]+”|「[^」]+」/g,'')) || !/[a-z]/i.test(text);
  const video=kind==='video';
  const h3=video && (!modelPreset || modelPreset.startsWith('h3-'));
  const target=(translate?!zh:zh)?'中文':'English';
  const direction=zh?'中 → 英':'英 → 中';
  const rules=[
    '你是分镜导演，直接交付生成模型可执行的提示词。只输出正文，语言为 '+target+'，不用外引号、Markdown、解释或空泛形容词。',
    '逐项保留主体数量、动作顺序、方向、尺度、因果、情绪和限制。保留原句中每个 <Picture N> 的编号和顺序。台词保持原文。禁止擅加角色、旁观者、乐器、音乐、文字。保留用户指定风格。',
    translate?'做跨语言改写，精准转译镜头术语、空间层次与动势，保留原有信息密度。':'短句补足可见细节，长文去重复、化解矛盾。先写主体和关键动作，再写空间、光影与材质。用周围环境的变化表现力量和尺度。',
    video?'按实际片长规划开始、转折、落点。以一条连续运镜追随主动作，明确速度变化和环境反馈。5秒以内只用一个镜头。首帧模式从已有构图直接开始，首尾帧模式说明两帧间动作，参考模式按编号绑定外观。':
      '静帧摄影。将时间过程压缩到最有张力的瞬间，用残留轨迹、空间遮挡和光源方向暗示前因后果。明确机位、焦点、主体占比和前中后景。禁止时间轴、音效和运镜指令。',
    h3?'MiniMax H3 工作流固定结构，严格依次输出 integrated_multimodal_description: 换行 [Shot 1] 画面及秒数节点，换行 overall_soundscape: 同步声场，换行 non_diegetic_music: 配乐。未指定配乐填 N/A。声场只写声音。':'',
    !nativeAudio?'声音字段均填 N/A。':'',
    !translate&&options.studioContext?'以下项目设定仅作背景资料，服从当前镜头要求。'+String(options.studioContext).slice(0,4100):'',
    !translate&&options.treatment?'本次润色重点 '+String(options.treatment).slice(0,120):'',
    '参数 '+JSON.stringify({modelPreset,mode,aspect,duration:video?duration:undefined,referenceCount,presets}),
    ...activeSkills.slice(0,2).map(s=>String(s.body||s.description||'').slice(0,700))
  ].join('\n');
  const prefix=translate?text.match(/^(?:<Picture\s+\d+>\s*)+/i)?.[0]||'':'';
  const source=text.slice(prefix.length);
  const task=translate&&!h3
    ? ['Translate the entire visual prompt into '+target+'. Return only the translation. Do not add a title or explanation.',
      'Keep all <Picture N> tags and quoted dialogue exactly as supplied. Preserve position, direction, motion and counts.'].join(' ')
    : rules;
  const llm=await call(llmConfig,task,source,{
    fast:true,
    returnError:true,
    quickPrompt:true,
    signal:options.signal,
    timeoutMs:20000,
    ollamaTimeoutMs:18000,
    localTimeoutMs:18000,
    maxTokens:Math.min(4096,Math.max(1024,text.length*3)),
    localMaxTokens:Math.min(1024,Math.max(480,text.length*3)),
  });
  let result=llm?.text?.trim()
    .replace(/^```(?:[a-zA-Z0-9_-]+)?\s*\n?/,'')
    .replace(/\n?```\s*$/,'')
    .trim()
    .replace(/^["“]([\s\S]*)["”]$/,'$1')
    .trim() || '';
  if(prefix&&result&&!result.startsWith(prefix.trim()))result=prefix.trim()+' '+result;
  // Auto-normalize H3 multimodal wrapper & mute audio fields instead of discarding valid LLM visual prose
  if(result&&h3){
    const hasHeader=/integrated_multimodal_description:/i.test(result);
    const hasSound=/overall_soundscape:/i.test(result);
    const hasMusic=/non_diegetic_music:/i.test(result);
    if(!hasHeader&&!hasSound){
      const defaultSound=nativeAudio
        ?(target==='中文'?'环境底声保持连续，动作发生处同步近场拟音。':'Continuous ambient soundscape with synchronized action foley.')
        :'N/A';
      result=framePrompt(result.replace(/^\[Shot\s*1\]\s*/i,'').trim(),defaultSound,'N/A');
    }else{
      if(!hasHeader)result='integrated_multimodal_description:\n'+(/\[Shot\s*1\]/i.test(result)?result:'[Shot 1] '+result);
      if(!/\[Shot\s*1\]/i.test(result))result=result.replace(/integrated_multimodal_description:\s*/i,'integrated_multimodal_description:\n[Shot 1] ');
      if(!hasSound)result+='\noverall_soundscape: '+(nativeAudio?(target==='中文'?'环境底声保持连续，动作同步近场拟音。':'Continuous ambient soundscape with action foley.'):'N/A');
      if(!hasMusic)result+='\nnon_diegetic_music: N/A';
    }
    if(!nativeAudio){
      result=result
        .replace(/overall_soundscape:[^\n]*/i,'overall_soundscape: N/A')
        .replace(/non_diegetic_music:[^\n]*/i,'non_diegetic_music: N/A');
    }
  }
  const body=result.split(/overall_soundscape:/i)[0];
  const details=body.replace(/integrated_multimodal_description:|\[Shot \d+\]|<Picture \d+>|[“「][^”」]*[”」]/gi,'');
  const spoken=text.match(/“[^”]+”|「[^」]+」/g)||[];
  const enoughDetail=translate||text.length>60||(
    details.length>=Math.max(42,text.length+20)&&
    visualCue.test(details)
  );
  const opposite=falls.test(text)&&!/上升|升起|升空|腾空|飞起|冲天|上浮/.test(text)&&/上升|升起|升空|腾空|飞起|冲天|上浮/.test(body);
  const valid=!opposite&&enoughDetail && spoken.every(line=>result.includes(line)||result.includes(line.slice(1,-1))) && result && result!==text && JSON.stringify(refs(text))===JSON.stringify(refs(result))
    && (!translate||target!=='English'||!chinese(details))
    && (target==='中文'?chinese(details):/[a-z]{3,}/i.test(body.replace(/integrated_multimodal_description:|\[Shot \d+\]|<Picture \d+>/gi,'')))
    && (!h3 || (/integrated_multimodal_description:[\s\S]*\[Shot 1\][\s\S]*overall_soundscape:[\s\S]*non_diegetic_music:/i.test(result) && !(duration<=5 && /Shot 2/i.test(result))))
    && (!video || nativeAudio || !h3 || /overall_soundscape:\s*N\/A\s*non_diegetic_music:\s*N\/A/i.test(result))
    && (translate || !falls.test(text) || falls.test(body))
    && (translate || !gathers.test(text) || gathers.test(body))
    && (text.length<180 || result.length>=text.length*.45);
  const apiError = llm?.apiError || '';
  const hasConfiguredApi = Boolean(llmConfig?.enabled && llmConfig?.baseUrl && llmConfig?.apiKey && llmConfig?.model);
  if(translate){
    if(!llm?.text){
      if(apiError)throw Error(`翻译失败：${apiError}（已保留原文）`);
      if(!hasConfiguredApi)throw Error('尚未配置大模型 API（未检测到本机 Ollama），请点击右下角「创作 Agent」→ 右上角齿轮配置大模型 API 后再使用中英互译');
      throw Error('未获得完整译文，请检查大模型服务或重试。已保留原文');
    }
    if(!valid)throw Error('未获得完整译文（参考标签或格式校验未通过），请重试。已保留原文');
    return {translated:result,direction,provider:llm.provider};
  }
  if(valid)return {enhanced:result,provider:llm.provider};
  result=localDirection(text,video,Number(duration),nativeAudio);
  if(video&&!h3&&result!==text)result=result.split('overall_soundscape:')[0].replace(/^integrated_multimodal_description:\s*\[Shot 1\]\s*/,'').trim();
  if(result===text){
    if(apiError)throw Error(`润色失败：${apiError}`);
    if(!hasConfiguredApi)throw Error('尚未配置大模型 API（未检测到本机 Ollama），离线规则仅支持简短中文润色；请点右下角「创作 Agent」→ 齿轮配置大模型 API');
  }
  return {enhanced:result,provider:result===text?'未获得有效改写，已保留原文':apiError?`本地镜头规则（大模型异常：${apiError}）`:'本地镜头规则'};
}
