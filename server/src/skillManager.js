import fs from 'node:fs';
import path from 'node:path';

const STARTER_SKILLS = [
  {
    filename: 'cinematic_film_director.md',
    content: `---
name: 电影大师光影与镜头 Skill
description: 为文生图/图生图/图生视频注入 35mm 变形宽银幕电影质感、体积光层次、真实胶片颗粒与自然运镜呼吸感
targets: t2i, edit, t2v, i2v, flf2v, ref2va, script
prompt_prefix: Shot on 35mm anamorphic cinema lens, ARRI Alexa 65 color science,
prompt_suffix: volumetric natural lighting, subtle film grain, rich shadow depth, realistic skin and fabric micro-texture, natural camera breathing, zero plastic CGI look
negative_prompt: plastic skin, oversaturated, cheap 3D render, stiff motion, blurry face, text watermark
---
# 电影级视觉与镜头语言规则

当应用于 **文生图 / 图生图** 时：
- 强制使用自然主光 + 轮廓逆光 + 环境反射光的三层布光结构，避免平光死白。
- 强调景深过渡（浅景深前景虚化）、电影级青橙或胶片暖调色彩科学，保留真实皮肤毛孔与织物纹理。

当应用于 **文生视频 / 图生视频 / 首尾帧** 时：
- 动作节奏要遵循物理惯性与微表情自然过渡，严禁大幅度瞬移或机械僵硬动作。
- 运镜采用缓慢推轨（Slow Push-In）或手持微呼吸感，保留与画面氛围匹配的 32kHz 立体声环境音效。
`,
  },
  {
    filename: 'guofeng_anime_aesthetics.md',
    content: `---
name: 国风动漫与水墨仙侠 Skill
description: 强化新国风电影动画质感、精致线条光影、工笔水墨云雾与衣袂流光物理动态
targets: t2i, edit, t2v, i2v, flf2v, ref2va, script
prompt_prefix: High-end Chinese animated film aesthetic, refined ink-wash and cel-shaded lighting,
prompt_suffix: flowing silk garments with ethereal particle trails, jade and gold accents, misty mountain atmosphere, razor-sharp clean line art, dramatic backlighting
negative_prompt: messy anatomy, muddy colors, low-res jpeg artifacts, Western cartoon style
---
# 国风美学与动态增强规范

- 构图注重东方留白与纵向层次（远山云海、中景楼阁人物、前景飞花或竹影）。
- 色彩以青绿山水、朱砂金箔、月白墨韵为主调，高光通透、暗部沉稳不发灰。
- 视频动态重点突出长发、宽袖、飘带随风舒展的流体物理美感，以及古筝/风铃/松涛的原生环境声。
`,
  },
  {
    filename: 'commercial_portrait_consistency.md',
    content: `---
name: 商业大片与角色一致性 Skill
description: 强化主角五官/服饰稳定性、棚拍级高定质感与多图参考 <Picture 1> 一致性防崩坏规则
targets: t2i, edit, t2v, i2v, flf2v, ref2va
prompt_prefix: Ultra-sharp commercial campaign photography, studio softbox key light with crisp rim separation,
prompt_suffix: strict facial identity and outfit continuity, natural hand anatomy, 8k micro-detail focus on eyes, clean uncluttered composition
negative_prompt: deformed face, extra fingers, morphing clothes, flickering identity, low contrast
---
# 商业人像与角色一致性规则

- 若存在参考图或首帧，严格锁定人物脸型、发型、服装材质与配饰，禁止中途换装或改变年龄特征。
- 人物眼神光清晰锐利，手部与肢体姿态保持自然解剖结构，镜头运动平稳不抖动。
`,
  },
];

function sanitizeId(filename) {
  return String(filename)
    .replace(/\\/g, '/')
    .replace(/\.(md|txt|json)$/i, '')
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]+/g, '_')
    .replace(/^_+|_+$/g, '') || `skill_${Date.now()}`;
}

export function parseSkillDocument(rawText, filename = 'custom_skill.md', filePath = null) {
  const ext = path.extname(filename).toLowerCase();
  const text = String(rawText || '').replace(/^\uFEFF/, '');

  // Support JSON Skill format directly
  if (ext === '.json') {
    try {
      const obj = JSON.parse(text);
      return {
        id: obj.id || sanitizeId(filename),
        filename,
        filePath,
        format: 'json',
        name: obj.name || path.basename(filename, ext),
        description: obj.description || '',
        targets: Array.isArray(obj.targets)
          ? obj.targets
          : String(obj.targets || 't2i,edit,t2v,i2v,flf2v,ref2va,script')
              .split(/[,\s]+/)
              .filter(Boolean),
        promptPrefix: obj.promptPrefix || obj.prompt_prefix || '',
        promptSuffix: obj.promptSuffix || obj.prompt_suffix || '',
        negativePrompt: obj.negativePrompt || obj.negative_prompt || '',
        lora: obj.lora || '',
        loraStrength: obj.loraStrength ?? obj.lora_strength ?? null,
        cfg: obj.cfg ?? null,
        steps: obj.steps ?? null,
        shiftVideo: obj.shiftVideo ?? obj.shift_video ?? null,
        shiftAudio: obj.shiftAudio ?? obj.shift_audio ?? null,
        body: obj.body || obj.instructions || '',
        raw: text,
      };
    } catch {
      // fall through as plain text
    }
  }

  // Parse YAML frontmatter if present (supports SKILL.md / Antigravity / Claude / Custom Markdown)
  const fm = {};
  let body = text.trim();
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (fmMatch) {
    const yamlBlock = fmMatch[1];
    body = fmMatch[2].trim();
    for (const line of yamlBlock.split(/\r?\n/)) {
      const m = /^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/.exec(line.trim());
      if (m) {
        let val = m[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        fm[m[1].toLowerCase()] = val;
      }
    }
  }

  // Infer name from frontmatter, first H1 heading, or filename
  const h1Match = /^#\s+(.+)$/m.exec(body);
  const name = fm.name || (h1Match ? h1Match[1].trim() : '') || path.basename(filename, ext);

  // Infer description from frontmatter or first non-heading line
  let description = fm.description || '';
  if (!description) {
    const firstLine = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('---'));
    description = (firstLine || '自定义提示词与参数增强 Skill').replace(/^[-*]\s*/, '').slice(0, 110);
  }

  const targetsRaw = fm.targets || 't2i, edit, t2v, i2v, flf2v, ref2va, script';
  const targets = targetsRaw
    .replace(/[\[\]]/g, '')
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const numOrNull = (v) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  return {
    id: sanitizeId(filename),
    filename,
    filePath,
    format: ext === '.txt' ? 'txt' : 'md',
    name,
    description,
    targets,
    promptPrefix: fm.prompt_prefix || fm.prefix || '',
    promptSuffix: fm.prompt_suffix || fm.suffix || '',
    negativePrompt: fm.negative_prompt || fm.negative || '',
    lora: fm.lora || '',
    loraStrength: numOrNull(fm.lora_strength),
    cfg: numOrNull(fm.cfg),
    steps: numOrNull(fm.steps),
    shiftVideo: numOrNull(fm.shift_video),
    shiftAudio: numOrNull(fm.shift_audio),
    body,
    raw: text,
  };
}

function extractCompactDirectives(body = '', maxChars = 260) {
  if (!body) return '';
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('---'))
    .map((l) => l.replace(/^[-*•\d.]+\s*/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l.length >= 4);
  let out = '';
  for (const l of lines) {
    if ((out + ' ' + l).length > maxChars) break;
    out = out ? `${out}; ${l}` : l;
  }
  return out;
}

export class SkillManager {
  constructor(skillsDir) {
    this.skillsDir = skillsDir;
    fs.mkdirSync(this.skillsDir, { recursive: true });
    this.seedStarterSkills();
  }

  seedStarterSkills() {
    const existing = fs.readdirSync(this.skillsDir).filter((f) => /\.(md|txt|json)$/i.test(f));
    if (existing.length > 0) return;
    for (const s of STARTER_SKILLS) {
      const dest = path.join(this.skillsDir, s.filename);
      if (!fs.existsSync(dest)) {
        fs.writeFileSync(dest, s.content, 'utf8');
      }
    }
  }

  /**
   * Hot-reloads all skills from skills/*.md, skills/*.txt, skills/*.json, and skills/<dir>/SKILL.md
   */
  listSkills() {
    if (!fs.existsSync(this.skillsDir)) fs.mkdirSync(this.skillsDir, { recursive: true });
    const entries = fs.readdirSync(this.skillsDir, { withFileTypes: true });
    const skills = [];

    for (const ent of entries) {
      if (ent.isFile() && /\.(md|txt|json)$/i.test(ent.name)) {
        const fullPath = path.join(this.skillsDir, ent.name);
        try {
          const stat = fs.statSync(fullPath);
          const raw = fs.readFileSync(fullPath, 'utf8');
          const parsed = parseSkillDocument(raw, ent.name, fullPath);
          skills.push({ ...parsed, updatedAt: stat.mtime.toISOString() });
        } catch {
          // ignore unreadable
        }
      } else if (ent.isDirectory()) {
        const subSkill = path.join(this.skillsDir, ent.name, 'SKILL.md');
        if (fs.existsSync(subSkill)) {
          try {
            const stat = fs.statSync(subSkill);
            const raw = fs.readFileSync(subSkill, 'utf8');
            const parsed = parseSkillDocument(raw, `${ent.name}.md`, subSkill);
            skills.push({ ...parsed, id: sanitizeId(ent.name), filename: `${ent.name}/SKILL.md`, updatedAt: stat.mtime.toISOString() });
          } catch {
            // ignore
          }
        }
      }
    }

    skills.sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
    return skills;
  }

  getSkill(id) {
    return this.listSkills().find((s) => s.id === id || s.filename === id) || null;
  }

  destination({ filename, name }) {
    const ext = filename && /\.(md|txt|json)$/i.test(filename) ? path.extname(filename).toLowerCase() : '.md';
    const safeStem = sanitizeId(filename || name || `skill_${Date.now()}`);
    const finalName = `${safeStem}${ext}`;
    const fullPath = path.join(this.skillsDir, finalName);
    return {fullPath, finalName};
  }

  saveSkillFile({ filename, name, content }) {
    const {fullPath, finalName} = this.destination({filename,name});
    const temp = fullPath + '.tmp';
    fs.writeFileSync(temp, String(content || ''), 'utf8');
    fs.renameSync(temp, fullPath);
    const stat = fs.statSync(fullPath);
    return { ...parseSkillDocument(String(content || ''), finalName, fullPath), updatedAt: stat.mtime.toISOString() };
  }

  deleteSkillFile(id) {
    const target = this.getSkill(id);
    if (!target || !target.filePath) return false;
    if (fs.existsSync(target.filePath)) {
      fs.unlinkSync(target.filePath);
    }
    return true;
  }

  /**
   * Resolves connected Skill nodes (by skillId or inline markdown) and compiles them
   * into real ComfyUI prompt conditioning + sampler/LoRA overrides.
   */
  async compileForGeneration({
    basePrompt = '',
    negativePrompt = '',
    kind = 'video',
    mode = 't2v',
    duration = 5,
    refImageCount = 0,
    skillRefs = [],
    llmConfig = null,
    callLLM = null,
  }) {
    if (!Array.isArray(skillRefs) || skillRefs.length === 0) {
      return {
        prompt: basePrompt,
        negativePrompt,
        paramOverrides: {},
        appliedSkills: [],
        compilerMode: 'none',
      };
    }

    const resolved = [];
    for (const ref of skillRefs) {
      if (!ref) continue;
      if (ref.enabled === false) continue;
      let skill = ref.skillId ? this.getSkill(ref.skillId) : null;
      const isDeprecatedCachedSkill = Boolean(
        ref.rawContent &&
          /micro\s+hit-?stop|directional\s+motion\s+blur\s+streaks|shockwave\s+dust\s+burst|Strictly\s+forbidden/i.test(ref.rawContent)
      );
      if (!skill && ref.rawContent) {
        skill = parseSkillDocument(ref.rawContent, ref.filename || `${ref.name || 'inline'}.md`);
      } else if (skill && ref.rawContent && ref.rawContent !== skill.raw && !isDeprecatedCachedSkill) {
        skill = { ...skill, ...parseSkillDocument(ref.rawContent, skill.filename, skill.filePath) };
      }
      if (!skill) continue;
      resolved.push({
        ...skill,
        strength: Number(ref.strength ?? 1.0),
        useLlmRewrite: ref.useLlmRewrite !== false,
      });
    }

    if (resolved.length === 0) {
      return {
        prompt: basePrompt,
        negativePrompt,
        paramOverrides: {},
        appliedSkills: [],
        compilerMode: 'none',
      };
    }

    // 1. Collect real ComfyUI parameter overrides (LoRA / CFG / Steps / Shift)
    const paramOverrides = {};
    const negParts = negativePrompt ? [negativePrompt] : [];
    for (const sk of resolved) {
      if (sk.lora) {
        paramOverrides.loraName = sk.lora;
        if (sk.loraStrength !== null) {
          paramOverrides.loraStrength = Number((sk.loraStrength * sk.strength).toFixed(2));
        }
      }
      if (sk.cfg !== null) paramOverrides.cfg = sk.cfg;
      if (sk.steps !== null) paramOverrides.steps = sk.steps;
      if (sk.shiftVideo !== null) paramOverrides.shiftVideo = sk.shiftVideo;
      if (sk.shiftAudio !== null) paramOverrides.shiftAudio = sk.shiftAudio;
      if (sk.negativePrompt) negParts.push(sk.negativePrompt);
    }

    const finalNegative = [...new Set(negParts.filter(Boolean))].join(', ');
    const appliedSkills = resolved.map((s) => ({
      id: s.id,
      name: s.name,
      strength: s.strength,
      hasLora: Boolean(s.lora),
      lora: s.lora || undefined,
    }));

    // 2. Clean MiniMax H3 Official 3-Section Positive-Only Compiler + Anti-Echo Guard
    // CRITICAL: MiniMax H3 BasicGuider runs at CFG=1.0 (NO negative branch!).
    // Negative phrases ("NO standing", "forbid hugging", "extra limbs", "blur") INJECT those unwanted concepts!
    // Also guard against small local 3B models echoing system-prompt placeholders verbatim.
    const stripNegativeClausesForH3 = (text = '') =>
      String(text)
        .replace(/\b(strictly\s+forbidden|explicitly\s+forbid|forbidding|forbid|avoid|do\s+not|never|zero|no)\b[^.\n;]*([.\n;]|$)/gi, ' ')
        .replace(/\b(micro\s+hit-?stop(\s+impact\s+frames)?|directional\s+motion\s+blur(\s+streaks)?|shockwave\s+dust\s+bursts?|spiky\s+anime\s+smear|extra\s+limbs?|contorted\s+anatomy|anatomically\s+impossible\s+contortions?|hugging|subtitles?|watermarks?)\b/gi, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\s+([,.;:])/g, '$1')
        .trim();

    const hasMetaEchoOrPoison = (text = '') => {
      if (!text || text.length < 24) return true;
      const badPatterns = [
        /Concrete\s+lens/i,
        /Explicitly\s+anchor/i,
        /Concrete\s+camera\s+moves/i,
        /Dynamic\s+camera\s+tracking\/angle/i,
        /Hard\s+cut\s+to\s+a\s+contrasting\s+camera\s+angle/i,
        /Hard\s+cut\s+to\s+dramatic\s+close\s+two-shot/i,
        /Concrete\s+32kHz\s+Foley/i,
        /strictly\s+forbid|explicitly\s+forbid|\bforbid\b|\bNO\s+standing|\bdo\s+NOT\b/i,
        /extra\s+limbs|anatomically\s+impossible|hugging|tactical\s+vest|modern\s+combat\s+gear/i,
        /###\s*Skill|^\s*---\s*$/m,
        /\[Characters\]/i,
        /\[Camera\s*&\s*Motion\]/i,
      ];
      return badPatterns.some((rx) => rx.test(text));
    };

    const composeOfficialH3Prompt = (rawUserPrompt, skills, refCount, durSec) => {
      const cleanedUser = stripNegativeClausesForH3(rawUserPrompt || 'Cinematic live-action scene');
      // If user ALREADY supplied official 3-section MiniMax H3 format, preserve it cleanly!
      if (/integrated_multimodal_description\s*:/i.test(cleanedUser)) {
        return cleanedUser;
      }
      const cutAt = Math.min(Math.max(2.0, Number((durSec * 0.48).toFixed(1))), Math.max(2.0, durSec - 1.5));
      const cutTs = `00:0${cutAt.toFixed(0)}.500`.replace(/^00:0(\d{2})/, '00:$1');
      const secInt = Math.floor(cutAt);
      const msInt = Math.round((cutAt - secInt) * 1000);
      const tsStr = `00:${String(secInt).padStart(2, '0')}.${String(msInt).padStart(3, '0')}`;

      const posPrefixes = skills
        .map((s) => stripNegativeClausesForH3(s.promptPrefix || ''))
        .filter(Boolean);
      const posSuffixes = skills
        .map((s) => stripNegativeClausesForH3(s.promptSuffix || ''))
        .filter(Boolean);
      const lookCue = (posPrefixes[0] || '35mm live-action cinema photography, crisp optical focus on faces and eyes, natural skin and fabric texture, directional rim lighting').replace(/[.。\s]+$/, '');
      const motionCue = (posSuffixes[0] || 'continuous grounded footwork, fluid physical movement, and contrasting editorial camera angles').replace(/[.。\s]+$/, '');

      const isCombat = /fight|clash|punch|kick|strike|combat|martial|wuxia|battle|sword|格斗|打斗|武侠|对决|出拳|交手/i.test(
        `${cleanedUser} ${skills.map((s) => s.name).join(' ')}`
      );

      let charLead = '';
      let shot2Action = '';
      if (refCount >= 2) {
        const extraTags = Array.from({ length: Math.max(0, refCount - 2) }, (_, i) => `<Picture ${i + 3}>`).join(', ');
        const extraStr = extraTags ? ` alongside ${extraTags}` : '';
        charLead = isCombat
          ? `The warrior from <Picture 1> and the warrior from <Picture 2>${extraStr} face off in full-body motion, keeping the exact facial features, hairstyle, ornaments, garments, and footwear of both <Picture 1> and <Picture 2>.`
          : `<Picture 1> and <Picture 2>${extraStr} appear together in the same frame, keeping the exact facial features, hairstyle, clothing, and footwear of both <Picture 1> and <Picture 2>.`;
        shot2Action = isCombat
          ? `a tight handheld medium close-up at eye level as <Picture 1> steps forward with a crisp strike and <Picture 2> pivots smoothly, raising a forearm parry and countering with sharp, focused facial expressions and clear eye detail under directional rim light.`
          : `a tight medium close-up capturing the natural expressions, eye contact, and subtle gestures of <Picture 1> and <Picture 2> under clear directional lighting.`;
      } else if (refCount === 1) {
        charLead = `The subject from <Picture 1> moves through the scene with exact facial features, hairstyle, and outfit preserved.`;
        shot2Action = `a tight medium close-up following <Picture 1> with clear facial detail, focused gaze, and fluid natural movement.`;
      } else {
        shot2Action = `a tight handheld medium close-up emphasizing crisp facial expressions, tactile fabric motion, and dramatic lighting.`;
      }

      const soundscape = isCombat
        ? 'Crisp footsteps striking stone pavement, snapping fabric folds, sharp forearm block impacts, swift exhales, and subtle night courtyard air.'
        : 'Natural spatial ambience, crisp footsteps, soft fabric rustle, and subtle environmental sound matching every movement.';
      const music = isCombat
        ? 'Sparse low taiko percussion accentuating the camera cut.'
        : 'N/A';

      return [
        'integrated_multimodal_description:',
        `[Shot 1] ${lookCue}. ${cleanedUser} ${charLead} Camera tracks smoothly laterally at medium-wide distance, capturing ${motionCue}.`,
        `[Shot 2] At ${tsStr}, the camera cuts to ${shot2Action}`,
        `overall_soundscape: ${soundscape}`,
        `non_diegetic_music: ${music}`,
      ].join('\n');
    };

    const wantsLlm = resolved.some((s) => s.useLlmRewrite);
    if (wantsLlm && typeof callLLM === 'function') {
      // If user ALREADY wrote official MiniMax H3 3-section format, keep it intact without letting a 3B model garble it!
      if (kind === 'video' && /integrated_multimodal_description\s*:/i.test(basePrompt || '')) {
        const cleanedDirect = stripNegativeClausesForH3(basePrompt);
        return {
          prompt: cleanedDirect,
          negativePrompt: finalNegative,
          paramOverrides,
          appliedSkills,
          compilerMode: 'official-h3-passthrough',
        };
      }

      const skillRulesBlock = resolved
        .map(
          (s, idx) =>
            `Skill ${idx + 1}: ${s.name}\n` +
            (s.promptPrefix ? `Visual look: ${stripNegativeClausesForH3(s.promptPrefix)}\n` : '') +
            (s.promptSuffix ? `Motion & framing: ${stripNegativeClausesForH3(s.promptSuffix)}\n` : '')
        )
        .join('\n');

      const refBindingRule =
        refImageCount >= 2
          ? `1. Reference binding: Mention EVERY tag from <Picture 1> to <Picture ${refImageCount}> explicitly in the actions. Keep their exact faces, hair, and outfits from the reference images without inventing new clothes or armor.\n`
          : `1. Keep all <Picture 1>, <Picture 2>, <Audio 1> tags intact if present.\n`;

      const cutSec = Math.min(Math.max(2.0, Number((duration * 0.48).toFixed(1))), Math.max(2.0, duration - 1.5));
      const cutStamp = `00:${String(Math.floor(cutSec)).padStart(2, '0')}.${String(Math.round((cutSec - Math.floor(cutSec)) * 1000)).padStart(3, '0')}`;

      const videoStructureRule =
        kind === 'video'
          ? `2. Write ONLY positive visual and audio descriptions (MiniMax H3 uses CFG=1, so use positive wording only). Follow this exact 3-part format (under 180 words total, English):\n` +
            `integrated_multimodal_description:\n` +
            `[Shot 1] <vivid scene, lighting, camera move, and concrete actions of the characters>\n` +
            `[Shot 2] At ${cutStamp}, the camera cuts to <contrasting tighter camera angle, crisp facial detail, and concrete follow-through action>\n` +
            `overall_soundscape: <1-3 sentences of crisp environmental and material impact Foley>\n` +
            `non_diegetic_music: <short music description or N/A>\n` +
            `3. Reply ONLY with the final prompt starting with "integrated_multimodal_description:".\n\n`
          : `2. Output ONLY the final compiled positive prompt text (no markdown headers, no explanations, 1 concise rich paragraph under 160 words).\n\n`;

      const sysPrompt =
        `You are a film director writing a clean positive-only prompt for ${kind === 'image' ? 'MOSS-Image / MiniMax H3 Image' : 'MiniMax H3 Video'}.\n` +
        `Mode: ${mode}, duration: ${duration}s.\n` +
        refBindingRule +
        videoStructureRule +
        skillRulesBlock;

      const llmRes = await callLLM(llmConfig, sysPrompt, `User scene:\n${basePrompt || 'Cinematic scene'}`);
      if (llmRes?.text && llmRes.text.trim().length > 16) {
        let rewritten = llmRes.text.trim().replace(/^["'`]+|["'`]+$/g, '');
        if (kind === 'video') {
          const idxStart = rewritten.search(/integrated_multimodal_description\s*:/i);
          if (idxStart > 0) rewritten = rewritten.slice(idxStart).trim();
          rewritten = stripNegativeClausesForH3(rewritten);
        }

        const missingRefTags =
          refImageCount >= 2
            ? Array.from({ length: refImageCount }, (_, i) => `<Picture ${i + 1}>`).filter(
                (t) => !new RegExp(t.replace(/\s+/g, '\\s*'), 'i').test(rewritten)
              )
            : [];

        const validVideo =
          kind !== 'video' ||
          (!hasMetaEchoOrPoison(rewritten) &&
            /integrated_multimodal_description\s*:/i.test(rewritten) &&
            /\[Shot\s*1\]/i.test(rewritten) &&
            missingRefTags.length === 0);

        if (validVideo && !hasMetaEchoOrPoison(rewritten)) {
          return {
            prompt: rewritten,
            negativePrompt: finalNegative,
            paramOverrides,
            appliedSkills,
            compilerMode: llmRes.provider || 'llm',
          };
        }

        // Guard tripped (e.g. local 3B model echoed placeholders, dropped <Picture i>, or leaked negative words):
        // Automatically use guaranteed-clean Official MiniMax H3 3-Section positive composer!
        if (kind === 'video') {
          return {
            prompt: composeOfficialH3Prompt(basePrompt, resolved, refImageCount, duration),
            negativePrompt: finalNegative,
            paramOverrides,
            appliedSkills,
            compilerMode: 'official-h3-guarded',
          };
        }
      }
    }

    // 3. Deterministic offline Skill prompt injection (official 3-section positive-only for video!)
    if (kind === 'video') {
      return {
        prompt: composeOfficialH3Prompt(basePrompt, resolved, refImageCount, duration),
        negativePrompt: finalNegative,
        paramOverrides,
        appliedSkills,
        compilerMode: 'official-h3-deterministic',
      };
    }

    const prefixes = [];
    const suffixes = [];
    for (const sk of resolved) {
      if (sk.promptPrefix) prefixes.push(sk.promptPrefix.trim());
      if (sk.promptSuffix) suffixes.push(sk.promptSuffix.trim());
      if (!sk.promptPrefix && !sk.promptSuffix && sk.body) {
        const compact = extractCompactDirectives(sk.body, 220);
        if (compact) suffixes.push(compact);
      }
    }

    const compiledPrompt = [...prefixes, basePrompt.trim(), ...suffixes]
      .filter(Boolean)
      .join(', ')
      .replace(/,\s*,+/g, ', ')
      .trim();

    return {
      prompt: compiledPrompt || basePrompt,
      negativePrompt: finalNegative,
      paramOverrides,
      appliedSkills,
      compilerMode: 'deterministic',
    };
  }
}
