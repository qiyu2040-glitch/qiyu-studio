/**
 * Deterministic MiniMax H3 Storyboard Quality & Anti-Collapse Auditor.
 * Evaluates shots + production bible against 6 objective H3 cinematography & CFG=1 rules,
 * producing an honest 0–100 score, exact per-shot issues, and a targeted repair prompt.
 */

function classifyScaleBucket(scaleText = '') {
  const s = String(scaleText || '').toLowerCase().trim();
  if (!s) return '';
  if (/大特写|特写|局部|extreme\s*close|close[\s-]*up|\becu\b|\bcu\b/.test(s)) return '特写 (CU)';
  if (/中近景|近景|胸景|medium\s*close|\bmcu\b/.test(s)) return '中近景 (MCU)';
  if (/大远景|远景|全景|航拍|establishing|extreme\s*wide|wide\s*shot|long\s*shot|\bews\b|\bws\b/.test(s)) return '远/全景 (WS)';
  if (/中景|中全景|半身|medium\s*shot|mid\s*shot|\bms\b/.test(s)) return '中景 (MS)';
  if (/过肩|主观|pov|ots/.test(s)) return '主观/过肩 (POV/OTS)';
  return s.slice(0, 14);
}

function normalizeLocationKey(loc = '') {
  return String(loc || '')
    .toLowerCase()
    .replace(/[\s·\-—_,，。.:：()（）[\]【】'"]/g, '')
    .replace(/^(内景|外景|日|夜|黄昏|清晨|黄昏|int|ext)/g, '')
    .trim();
}

function locationsClearlyDiffer(locA, locB) {
  const a = normalizeLocationKey(locA);
  const b = normalizeLocationKey(locB);
  if (!a || !b || a.length < 2 || b.length < 2) return false;
  if (a === b) return false;
  if (a.includes(b) || b.includes(a)) return false;
  // Check shared meaningful characters overlap (>= 50% of shorter string means likely same place)
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  let shared = 0;
  for (const ch of new Set(shorter)) {
    if (longer.includes(ch)) shared += 1;
  }
  return shared / Math.max(1, new Set(shorter).size) < 0.5;
}

function countSemanticUnits(text = '') {
  const zh = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const en = (text.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9']+/g) || []).length;
  return zh + en;
}

function extractVisualSection(h3Prompt = '') {
  const raw = String(h3Prompt || '');
  const idx = raw.search(/overall_soundscape\s*:/i);
  const body = idx >= 0 ? raw.slice(0, idx) : raw;
  return body.replace(/integrated_multimodal_description\s*:/i, '').trim();
}

import {storyUnits,speaker} from './storyBeats.js';
export function auditStoryboardForH3({ shots = [], bible = null, story='' } = {}) {
  const list = Array.isArray(shots) ? shots : [];
  if (list.length === 0) {
    return {
      score: 0,
      grade: '-',
      passedCount: 0,
      totalShots: 0,
      errorCount: 0,
      warnCount: 0,
      issues: [],
      fixPrompt: '',
    };
  }

  const issues = [];
  const bibleChars = Array.isArray(bible?.characters) ? bible.characters : [];

  const pushIssue = ({ shotNumber, shotNumbers, rule, severity, penalty, title, detail, suggestion }) => {
    issues.push({
      id: `${rule}-${shotNumber || (shotNumbers || []).join('_')}-${issues.length + 1}`,
      shotNumber: shotNumber ?? null,
      shotNumbers: shotNumbers || (shotNumber ? [shotNumber] : []),
      rule,
      severity, // 'error' | 'warn'
      penalty,
      title,
      detail,
      suggestion,
    });
  };

  // Per-shot deterministic rules (Rules 1, 2, 3, 4, 6)
  list.forEach((shot, idx) => {
    const num = Number(shot?.shotNumber) || idx + 1;
    const dur = Math.max(1, Number(shot?.duration) || 5);
    const mode = String(shot?.recommendedMode || 'flf2v').toLowerCase();
    const h3 = String(shot?.h3Prompt || '').trim();
    const visual = String(shot?.visual || '').trim();
    const textToInspect = h3 || visual;

    // Rule 1: CFG=1 Negative Words Check
    const sanitizedForNeg = textToInspect
      .replace(/non_diegetic_music\s*:\s*N\/A\b/gi, '')
      .replace(/non_diegetic_music\s*:\s*无\s*$/gim, '');
    const negMatches = new Set();
    const zhNegRe =
      /(?:不要|禁止|切勿|避免|不能出现|不得出现|不可出现|不要出现|严禁|请勿|没有(?!关系|问题|多余|声|人声|对白|配乐)|无(?:水印|字幕|变形|模糊|杂音|畸形|残缺|多余))/g;
    const enNegRe =
      /(?:^|[\s,.;:!?()[\]])(no\s+(?!music\b|bgm\b|dialogue\b|voice\b|score\b)|without\b|don't\b|do\s+not\b|never\b|avoid\b|forbid\b|not\s+showing\b)/gi;

    let m;
    while ((m = zhNegRe.exec(sanitizedForNeg)) !== null) {
      negMatches.add(m[0].trim());
    }
    while ((m = enNegRe.exec(sanitizedForNeg)) !== null) {
      negMatches.add((m[1] || m[0]).trim());
    }
    if (negMatches.size > 0) {
      const sample = Array.from(negMatches).slice(0, 4).join(' / ');
      pushIssue({
        shotNumber: num,
        rule: 'negative_words',
        severity: 'error',
        penalty: 8,
        title: 'CFG=1 否定词禁忌',
        detail: `第 ${num} 镜提示词包含否定表达（${sample}），MiniMax H3 在 CFG=1 下会把否定词反向画出来。`,
        suggestion: `删除「${sample}」，改用纯正向可见的画面/光线/材质描写（无配乐仅在 non_diegetic_music 写 N/A）。`,
      });
    }

    // Rule 2: Official MiniMax H3 3-Section Syntax Completeness
    const missingParts = [];
    if (!/integrated_multimodal_description\s*:/i.test(h3)) missingParts.push('integrated_multimodal_description:');
    if (!/\[Shot\s*1\]/i.test(h3)) missingParts.push('[Shot 1]');
    if (!/overall_soundscape\s*:/i.test(h3)) missingParts.push('overall_soundscape:');
    if (!/non_diegetic_music\s*:/i.test(h3)) missingParts.push('non_diegetic_music:');
    if (missingParts.length > 0) {
      pushIssue({
        shotNumber: num,
        rule: 'h3_structure',
        severity: missingParts.length >= 3 ? 'error' : 'warn',
        penalty: missingParts.length >= 3 ? 7 : 5,
        title: 'H3 三段式结构缺失',
        detail: `第 ${num} 镜 h3Prompt 缺少官方字段：${missingParts.join('、')}。`,
        suggestion: '补齐 integrated_multimodal_description ([Shot 1]...)、overall_soundscape 与 non_diegetic_music 三段式格式。',
      });
    }

    // Rule 3: Single-Shot Motion Density Overload vs Duration
    const visualSection = extractVisualSection(h3 || visual);
    const shotTags = (visualSection.match(/\[Shot\s*\d+\]/gi) || []).length;
    const seqConnectors = (
      visualSection.match(/(?:然后|接着|随即|紧接着|随后|紧随其后|紧跟着|同时又|下一秒又|and then|then immediately|afterwards)/gi) || []
    ).length;
    const unitCount = countSemanticUnits(visualSection);

    const cutOverload = (dur <= 5 && shotTags >= 3) || (dur <= 8 && shotTags >= 4);
    const actionOverload = dur <= 5 && seqConnectors >= 3;
    const densityOverload = dur <= 5 && unitCount > 280;

    if (cutOverload || actionOverload || densityOverload) {
      const reasons = [];
      if (cutOverload) reasons.push(`${dur}s 内塞入 ${shotTags} 次切镜`);
      if (actionOverload) reasons.push(`${dur}s 内连续串接 ${seqConnectors} 次动作跳转`);
      if (densityOverload) reasons.push(`${dur}s 画面词量过高（约 ${unitCount} 语义词）`);
      pushIssue({
        shotNumber: num,
        rule: 'motion_overload',
        severity: cutOverload || actionOverload ? 'error' : 'warn',
        penalty: cutOverload || actionOverload ? 7 : 4,
        title: '单镜动作密度过载风险',
        detail: `第 ${num} 镜（${dur}s）存在物理崩坏风险：${reasons.join('，')}。`,
        suggestion: `精简为 ${dur <= 5 ? '1 个核心动作 + 最多 1 次 [Shot 2] 切镜' : '最多 2 个连贯动作'}，或拉长时长 / 拆成两个镜头。`,
      });
    }

    // Rule 4: Character Anchor <Picture N> Consistency Lock
    const picTags = textToInspect.match(/<Picture\s*(\d+)>/gi) || [];
    const shotCharText = `${shot?.character || ''} ${visual}`.toLowerCase();
    const matchedBibleChar = bibleChars.find(
      (c) => c?.name && String(c.name).trim().length >= 1 && shotCharText.includes(String(c.name).trim().toLowerCase())
    );
    const hasExplicitChar = Boolean(String(shot?.character || '').trim());
    const isSceneOnly = !hasExplicitChar && !matchedBibleChar && Boolean(String(shot?.location || '').trim());
    const needsAnchor = (mode === 'ref2va' && !isSceneOnly) || Boolean(matchedBibleChar);
    if (needsAnchor && picTags.length === 0) {
      const expectedSlot = matchedBibleChar?.slot ? `<Picture ${matchedBibleChar.slot}>` : '<Picture 1>';
      pushIssue({
        shotNumber: num,
        rule: 'character_anchor',
        severity: mode === 'ref2va' ? 'error' : 'warn',
        penalty: mode === 'ref2va' ? 6 : 4,
        title: '缺少角色锚点标签',
        detail: `第 ${num} 镜（${mode === 'ref2va' ? 'Ref2VA 模式' : `角色「${matchedBibleChar?.name}」出场`}）未在 h3Prompt 中显式引用 ${expectedSlot}，容易出现换脸或换装漂移。`,
        suggestion: `在 [Shot 1] 主体描述中显式写入 ${expectedSlot} 并重申核心发型与服装锚点。`,
      });
    } else if (matchedBibleChar?.slot && picTags.length > 0) {
      const expectedTag = `<picture ${matchedBibleChar.slot}>`;
      const hasExpected = picTags.some((t) => t.toLowerCase().replace(/\s+/g, ' ') === expectedTag);
      if (!hasExpected) {
        pushIssue({
          shotNumber: num,
          rule: 'character_anchor',
          severity: 'warn',
          penalty: 3,
          title: '角色槽位编号不一致',
          detail: `第 ${num} 镜出场角色「${matchedBibleChar.name}」在制作圣经中绑定为 <Picture ${matchedBibleChar.slot}>，但 h3Prompt 中仅写了 ${picTags.join(', ')}。`,
          suggestion: `将角色「${matchedBibleChar.name}」的引用槽位统一修正为 <Picture ${matchedBibleChar.slot}>。`,
        });
      }
    }

    // Rule 6: FLF2V & Continuity Transition Checks
    if (idx === 0 && mode === 'flf2v') {
      pushIssue({
        shotNumber: num,
        rule: 'continuity_transition',
        severity: 'error',
        penalty: 6,
        title: '第 1 镜误用 FLF2V 首尾帧',
        detail: '第 1 镜不存在上一镜尾帧，设为 flf2v 会导致画布无法承接首帧。',
        suggestion: '将第 1 镜 recommendedMode 改为 ref2va（带 <Picture 1> 角色锚点）或 t2v。',
      });
    } else if (idx > 0 && mode === 'flf2v') {
      const prev = list[idx - 1];
      if (locationsClearlyDiffer(prev?.location, shot?.location)) {
        pushIssue({
          shotNumber: num,
          rule: 'continuity_transition',
          severity: 'error',
          penalty: 6,
          title: '跨场景误用 FLF2V 衔接',
          detail: `第 ${num} 镜场景「${shot.location}」与上一镜「${prev.location}」不同，继续用 flf2v 承接上一镜尾帧会产生鬼影形变。`,
          suggestion: '跨场景切换的第 1 镜请改为 ref2va（或 t2v），并补写 <Picture N> 角色锚点。',
        });
      } else if (!String(shot?.transitionNote || '').trim()) {
        pushIssue({
          shotNumber: num,
          rule: 'continuity_transition',
          severity: 'warn',
          penalty: 3,
          title: 'FLF2V 缺少姿态衔接说明',
          detail: `第 ${num} 镜采用 flf2v 首尾帧接续，但未填写 transitionNote（起止姿态与画面衔接说明）。`,
          suggestion: '补充 transitionNote，写清「承接上一镜尾帧的站位/光线/动作方向 → 本镜结尾定格姿态」。',
        });
      }
    }
  });

  // Rule 5: Consecutive Monotonous Shot Scales (>= 3 in a row)
  let runBucket = '';
  let runStartIdx = 0;
  const flushRun = (endIdxExclusive) => {
    const runLen = endIdxExclusive - runStartIdx;
    if (runBucket && runLen >= 3) {
      const nums = list.slice(runStartIdx, endIdxExclusive).map((s, k) => Number(s?.shotNumber) || runStartIdx + k + 1);
      pushIssue({
        shotNumber: nums[0],
        shotNumbers: nums,
        rule: 'scale_monotony',
        severity: 'warn',
        penalty: 6,
        title: '连续景别单调',
        detail: `第 ${nums[0]}–${nums[nums.length - 1]} 镜连续 ${runLen} 镜使用同类型景别「${runBucket}」，视觉节奏缺乏起伏。`,
        suggestion: `将其中 1–2 镜调整为对比景别（例如远/全景 → 中景 → 特写交替），增强电影节奏感。`,
      });
    }
  };
  list.forEach((shot, idx) => {
    const bucket = classifyScaleBucket(shot?.scale);
    if (bucket && bucket === runBucket) {
      return;
    }
    flushRun(idx);
    runBucket = bucket;
    runStartIdx = idx;
  });
  flushRun(list.length);

  const clean=s=>String(s||'').replace(/[\s，、。！？，,.!？“”:：]/gu,'');
  const visuals=new Map();
  const dialogueByActor=new Map();
  for(const shot of list){
    for(const line of String(shot?.dialogueAudio||'').split(/\n|[；;](?=[^：:；;]{1,12}[：:])/)){
      const actor=speaker(line);
      if(actor)dialogueByActor.set(actor,(dialogueByActor.get(actor)||'')+clean(line.replace(/^[^:：]+[:：]/,'')));
    }
  }
  list.forEach((s,i)=>{
    if(!s)return;
    const n=s.shotNumber||i+1;
    const warn=(rule,title,detail,suggestion,penalty=8)=>pushIssue({shotNumber:n,rule,title,detail,suggestion,severity:'warn',penalty});
    const v=clean(s.visual);
    if(v&&visuals.has(v))warn('duplicate','画面重复','与第 '+visuals.get(v)+' 镜相同','改为听者反应、道具或后续动作');
    if(v)visuals.set(v,n);
    if(s.repairNeeded)warn('repair','待复核补镜','模型未提供此镜','单独精修或确认补镜');
    if(s.suggestion&&i&&s.sourceText===list[i-1].sourceText)warn('added','导演补写','与上一镜来自同一句原文','确认是否保留补充动作',3);
    const lines=String(s.dialogueAudio||'').split(/\n/);
    const words=lines.filter(t=>speaker(t)||/^(旁白|解说|口播)[：:]/.test(t)).map(t=>t.replace(/^[^:：]+[:：]/,'')).join('');
    if(clean(words).length>5*s.duration)warn('speech','对白可能说不完','按每秒约 5 字估算需 '+Math.ceil(clean(words).length/5)+' 秒','试读后拆句或延长镜头');
    for(const role of new Set(lines.map(speaker).filter(Boolean))){
      if(!s.character?.includes(role)||!bibleChars.some(c=>c.name===role))warn('speaker','核对说话人',role+' 未绑定到本镜和角色表','检查角色或标明画外音');
    }
    if(s.location?.includes('→'))warn('scene','同镜跨场','镜头包含多个地点','按场次拆分');
  });
  if(typeof story==='string'&&story.trim()){
    for(const u of storyUnits(story)){
      const actor=speaker(u.text);
      if(!actor)continue;
      const text=clean(u.text.replace(/^[^:：]+[:：]/,''));
      const spoken=dialogueByActor.get(actor)||'';
      const pos=spoken.indexOf(text);
      if(pos>=0){
        dialogueByActor.set(actor,spoken.slice(0,pos)+'\n'+spoken.slice(pos+text.length));
        continue;
      }
      const matches=list.filter(s=>s&&(s.sourceLine===u.lineNo||s.sourceText?.includes(u.text)));
      const shot=matches.find(s=>String(s.dialogueAudio||'').includes(actor))||matches[0]||
        list.find(s=>s?.character?.includes(actor)&&(!u.scene||s.location===u.scene));
      pushIssue({shotNumbers:shot?[shot.shotNumber||list.indexOf(shot)+1]:[],rule:'coverage',severity:'warn',penalty:12,
        title:'原文对白待核对',detail:'原文第 '+u.lineNo+' 行未原样匹配 · '+u.text.slice(0,60),suggestion:'对照原文补回或确认改写'});
    }
  }
  // Score calculation
  const totalPenalty = issues.reduce((acc, it) => acc + (Number(it.penalty) || 0), 0);
  const score = Math.max(0, Math.min(100, Math.round(100 - totalPenalty)));
  const grade = score >= 92 ? 'S' : score >= 85 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D';
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warn').length;

  const flaggedShotSet = new Set();
  for (const it of issues) {
    for (const n of it.shotNumbers || []) flaggedShotSet.add(n);
  }
  const passedCount = list.filter((s, idx) => !flaggedShotSet.has(Number(s?.shotNumber) || idx + 1)).length;

  const fixPrompt =
    issues.length > 0
      ? [
          `请作为 MiniMax H3 分镜总监，按以下质检引擎检出的 ${issues.length} 项问题进行定向精修（请使用 patch_shots 仅修复问题镜头，不要破坏已通过质检的镜头，并确保修复后零否定词、严格遵守三段式语法与景别交替律）：`,
          ...issues.map((it, i) => `${i + 1}. [${it.severity === 'error' ? '严重' : '建议'} · ${it.title}] ${it.detail} → 建议：${it.suggestion}`),
        ].join('\n')
      : '';

  return {
    score,
    grade,
    passedCount,
    totalShots: list.length,
    errorCount,
    warnCount,
    issues,
    fixPrompt,
  };
}
