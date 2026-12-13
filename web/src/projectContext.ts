import type { AssetItem, CanvasNode, CanvasTabPage, CharacterItem } from './types/canvas';

export interface ShotCandidate {
  scriptId: string;
  scriptTitle: string;
  shotId: string;
  shotNumber: number;
  label: string;
  score: number;
  recommended: boolean;
}

export interface CharacterSceneTrack {
  name: string;
  appearanceLock: string;
  scenes: string[];
  canvases: string[];
  shots: string[];
  warnings: string[];
}

export interface ProjectContextSummary {
  castMatrix: CharacterSceneTrack[];
  audioLines: string[];
  videoUrls: string[];
  imageUrls: string[];
}

/**
 * Score script shots against a legacy unlinked image/video node so the user can
 * explicitly confirm and bind `shotLink` without silent guessing.
 */
export function suggestShotBindings(
  node: CanvasNode,
  pages: Array<{ id: string; name: string; nodes: CanvasNode[] }>,
): ShotCandidate[] {
  const title = String(node.title || '');
  const prompt = String(node.prompt || '');
  const titleNumMatch = title.match(/(?:镜(?:头)?|shot|#|第)\s*0*(\d+)/i);
  const titleNum = titleNumMatch ? Number(titleNumMatch[1]) : null;
  const promptTokens = new Set(
    (prompt.toLowerCase().match(/[\u4e00-\u9fff]{2,4}|[a-z0-9]{3,}/g) || []).slice(0, 40),
  );

  const out: ShotCandidate[] = [];
  for (const page of pages) {
    for (const n of page.nodes) {
      const shots = n.scriptData?.shots;
      if (!Array.isArray(shots) || !shots.length) continue;
      for (const shot of shots) {
        let score = 0;
        if (titleNum !== null && Number(shot.shotNumber) === titleNum) score += 60;
        if (shot.arc && title.includes(shot.arc)) score += 30;
        if (shot.location && (title.includes(shot.location) || prompt.includes(shot.location))) score += 20;
        if (shot.character && (title.includes(shot.character) || prompt.includes(shot.character))) score += 15;
        const shotText = `${shot.arc || ''} ${shot.location || ''} ${shot.visual || ''} ${shot.h3Prompt || ''}`.toLowerCase();
        let hits = 0;
        for (const tok of promptTokens) {
          if (shotText.includes(tok)) hits++;
        }
        score += Math.min(40, hits * 5);
        out.push({
          scriptId: n.id,
          scriptTitle: n.title || page.name,
          shotId: shot.id,
          shotNumber: Number(shot.shotNumber || 0),
          label: `${n.title || page.name} · 镜${shot.shotNumber} ${shot.location || shot.arc || ''}`.trim(),
          score,
          recommended: score >= 35,
        });
      }
    }
  }
  out.sort((a, b) => b.score - a.score || a.shotNumber - b.shotNumber);
  return out;
}

/**
 * Build a cross-scene character consistency matrix plus audio/video/image references
 * across all canvases and project assets.
 */
export function buildProjectContextSummary(
  pages: Array<Pick<CanvasTabPage, 'id' | 'name' | 'nodes'>>,
  characters: CharacterItem[],
  assets: AssetItem[],
  projectId: string,
): ProjectContextSummary {
  const map = new Map<string, {
    name: string;
    short: string;
    appearanceLock: string;
    scenes: Set<string>;
    canvases: Set<string>;
    shots: Set<string>;
  }>();

  const registerChar = (rawName: string, lock = '') => {
    const clean = String(rawName || '').trim();
    if (!clean) return;
    const short = clean.split(/[ ··(（]/)[0].trim();
    if (short.length < 2) return;
    const existing = map.get(short);
    if (existing) {
      if (!existing.appearanceLock && lock) existing.appearanceLock = lock;
      return;
    }
    map.set(short, {
      name: clean,
      short,
      appearanceLock: String(lock || '').trim(),
      scenes: new Set<string>(),
      canvases: new Set<string>(),
      shots: new Set<string>(),
    });
  };

  for (const c of characters) {
    registerChar(c.name, c.description || c.prompt || '');
  }
  for (const page of pages) {
    for (const n of page.nodes) {
      for (const c of n.scriptData?.bible?.characters || []) {
        registerChar(c.name, c.appearanceLock || '');
      }
    }
  }

  const audioLines: string[] = [];
  const videoSet = new Set<string>();
  const imageSet = new Set<string>();

  for (const page of pages) {
    for (const n of page.nodes) {
      if (n.kind === 'video' && n.mediaUrl?.startsWith('/media/')) videoSet.add(n.mediaUrl);
      if (n.kind === 'video' && n.lastFrameUrl?.startsWith('/media/')) imageSet.add(n.lastFrameUrl);
      if (n.kind === 'image' && n.mediaUrl?.startsWith('/media/')) imageSet.add(n.mediaUrl);

      // Collect audio node dialogue / TTS / track summaries
      if (n.kind === 'audio' && n.audioData) {
        const spoken = n.prompt || n.text || n.audioData.sourceLabel || '';
        const audioDesc = [
          n.title || n.audioData.name,
          spoken ? `台词/说明「${spoken.slice(0, 140)}」` : '',
          n.audioData.duration ? `${Number(n.audioData.duration).toFixed(1)}s` : '',
        ].filter(Boolean).join(' · ');
        if (audioDesc) audioLines.push(`[音频] ${page.name} / ${audioDesc}`);
      }

      // Collect script dialogue & scene appearances
      if (n.scriptData?.shots?.length) {
        for (const shot of n.scriptData.shots) {
          if (shot.dialogueAudio) {
            audioLines.push(`[分镜台词] 镜${shot.shotNumber}(${shot.location || '未定场景'})：${shot.dialogueAudio.slice(0, 140)}`);
          }
          const corpus = `${shot.character || ''} ${shot.visual || ''} ${shot.dialogueAudio || ''} ${shot.h3Prompt || ''}`;
          for (const entry of map.values()) {
            if (corpus.includes(entry.short)) {
              if (shot.location) entry.scenes.add(shot.location);
              entry.canvases.add(page.name);
              entry.shots.add(`镜${shot.shotNumber} ${shot.location || shot.arc || ''}`.trim());
            }
          }
        }
      }

      // Match video/image/text nodes against registered characters
      if (n.kind === 'video' || n.kind === 'image' || n.kind === 'text') {
        const corpus = `${n.title || ''} ${n.prompt || ''} ${n.text || ''}`;
        for (const entry of map.values()) {
          if (corpus.includes(entry.short)) {
            entry.canvases.add(page.name);
            entry.shots.add(n.title || n.id);
          }
        }
      }
    }
  }

  for (const a of assets.filter((x) => x.projectId === projectId)) {
    if (a.type === 'image' && a.url?.startsWith('/media/')) imageSet.add(a.url);
    if (a.type === 'video') {
      if (a.url?.startsWith('/media/')) videoSet.add(a.url);
      if (a.lastFrameUrl?.startsWith('/media/')) imageSet.add(a.lastFrameUrl);
    }
    if (a.type === 'audio' && a.name) {
      audioLines.push(`[音频资产] ${a.name}${a.duration ? ` (${Number(a.duration).toFixed(1)}s)` : ''}`);
    }
  }

  const castMatrix: CharacterSceneTrack[] = [];
  for (const entry of map.values()) {
    const scenes = [...entry.scenes];
    const canvases = [...entry.canvases];
    const shots = [...entry.shots];
    if (!shots.length && !scenes.length) continue;
    const warnings: string[] = [];
    if (!entry.appearanceLock) warnings.push('缺少外观锁定描述');
    if (scenes.length > 1 && !entry.appearanceLock) warnings.push(`跨 ${scenes.length} 个场景出场需固定服装外貌`);
    castMatrix.push({
      name: entry.name,
      appearanceLock: entry.appearanceLock,
      scenes,
      canvases,
      shots,
      warnings,
    });
  }

  return {
    castMatrix,
    audioLines: [...new Set(audioLines)].slice(0, 60),
    videoUrls: [...videoSet],
    imageUrls: [...imageSet],
  };
}
