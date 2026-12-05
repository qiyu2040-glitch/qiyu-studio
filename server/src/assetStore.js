import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';

export class AssetStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.mediaDir = path.join(dataDir, 'media');
    this.exportsDir = path.join(dataDir, 'exports');
    this.dbPath = path.join(dataDir, 'db.json');

    fs.mkdirSync(this.mediaDir, { recursive: true });
    fs.mkdirSync(this.exportsDir, { recursive: true });

    this.db = this.load();
    if (!Array.isArray(this.db.skills)) this.db.skills = [];
    if (!Array.isArray(this.db.deletedSampleUrls)) this.db.deletedSampleUrls = [];
    this.seedExistingMiniMaxSamples();
  }

  load() {
    if (fs.existsSync(this.dbPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
      } catch {
        // reset on corruption
      }
    }
    return {
      assets: [],
      characters: [
        {
          id: 'char-lin',
          name: '林夏 · 赛博信使',
          tag: '主角',
          description: '24岁女性，黑色短发配银灰挑染，身穿防雨机能风衣与青色发光立领，神情冷静锐利',
          prompt: 'Young East Asian female cyberpunk courier, short black hair with subtle silver streak, dark waterproof tactical trench coat with glowing cyan collar trim, sharp calm eyes, 35mm cinematic portrait',
          imageUrl: '',
          voiceHint: '冷静清晰的女中音，语速沉稳',
        },
        {
          id: 'char-chen',
          name: '陈默 · 档案修复师',
          tag: '配角',
          description: '35岁男性，微卷深棕发，金属半框眼镜，磨损深蓝工装夹克，手持胶片投影盒',
          prompt: '35-year-old East Asian male archivist, wavy dark hair, thin titanium half-rim glasses, weathered navy utility jacket, holding vintage film canister, warm tungsten rim light',
          imageUrl: '',
          voiceHint: '低沉温和的男声，略带沙哑',
        },
      ],
      project: null,
    };
  }

  save() {
    fs.writeFileSync(this.dbPath, JSON.stringify(this.db, null, 2), 'utf8');
  }

  seedExistingMiniMaxSamples() {
    const sampleDirs = [process.env.SAMPLE_VIDEO_DIR].filter(Boolean);
    let changed = false;
    for (const dir of sampleDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const fname of fs.readdirSync(dir)) {
        if (!/\.mp4$/i.test(fname)) continue;
        const src = path.join(dir, fname);
        const targetName = `sample_${fname}`;
        const dest = path.join(this.mediaDir, targetName);
        if (!fs.existsSync(dest)) {
          try {
            fs.copyFileSync(src, dest);
          } catch {
            continue;
          }
        }
        const url = `/media/${targetName}`;
        if ((this.db.deletedSampleUrls || []).includes(url)) continue;
        if (!this.db.assets.some((a) => a.url === url)) {
          this.db.assets.unshift({
            id: `asset-${uuidv4().slice(0, 8)}`,
            name: `MiniMax H3 实机样例 · ${fname.replace(/\.mp4$/i, '')}`,
            type: 'video',
            url,
            source: 'comfy-local',
            duration: 2.33,
            resolution: fname.includes('HD') ? '960×544' : '672×384',
            hasAudio: true,
            createdAt: new Date().toISOString(),
          });
          changed = true;
        }
      }
    }
    if (changed) this.save();
  }

  resolveMediaPath(urlOrPath) {
    if (!urlOrPath) return null;
    if (fs.existsSync(urlOrPath)) return urlOrPath;
    if (urlOrPath.startsWith('/media/')) {
      return path.join(this.mediaDir, path.basename(urlOrPath));
    }
    if (urlOrPath.startsWith('/exports/')) {
      return path.join(this.exportsDir, path.basename(urlOrPath));
    }
    return null;
  }

  addAsset(asset) {
    const entry = {
      id: asset.id || `asset-${uuidv4().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
      projectName: asset.projectName || this.db.project?.name || '未命名项目',
      ...asset,
    };
    this.db.assets.unshift(entry);
    if (this.db.assets.length > 200) this.db.assets = this.db.assets.slice(0, 200);
    this.save();
    return entry;
  }

  listAssets(type) {
    if (!type || type === 'all') return this.db.assets;
    if (type === 'saved') return this.db.assets.filter((a) => Boolean(a.saved));
    if (type === 'uploaded') return this.db.assets.filter((a) => a.source === 'upload');
    if (type === 'history') return this.db.assets.filter((a) => a.source !== 'upload');
    return this.db.assets.filter((a) => a.type === type);
  }

  toggleAssetSaved(id, saved) {
    const item = this.db.assets.find((a) => a.id === id);
    if (!item) return null;
    item.saved = saved !== undefined ? Boolean(saved) : !item.saved;
    this.save();
    return item;
  }

  deleteAsset(id) {
    const idx = this.db.assets.findIndex((a) => a.id === id);
    if (idx < 0) return null;
    const [removed] = this.db.assets.splice(idx, 1);
    if (removed.url && removed.url.startsWith('/media/sample_')) {
      if (!Array.isArray(this.db.deletedSampleUrls)) this.db.deletedSampleUrls = [];
      if (!this.db.deletedSampleUrls.includes(removed.url)) {
        this.db.deletedSampleUrls.push(removed.url);
      }
    }
    this.save();
    // Clean up backing file if no other asset references it
    if (removed.url && !this.db.assets.some((a) => a.url === removed.url)) {
      const fullPath = this.resolveMediaPath(removed.url);
      if (fullPath && fs.existsSync(fullPath)) {
        try {
          fs.unlinkSync(fullPath);
        } catch {
          // non-fatal
        }
      }
    }
    return removed;
  }

  listSkills() {
    return this.db.skills || [];
  }

  upsertSkill(skill) {
    if (!Array.isArray(this.db.skills)) this.db.skills = [];
    const id = skill.id || `skill-${uuidv4().slice(0, 8)}`;
    const entry = {
      id,
      name: skill.name || '未命名工作流 Skill',
      description: skill.description || '',
      nodes: Array.isArray(skill.nodes) ? skill.nodes : [],
      edges: Array.isArray(skill.edges) ? skill.edges : [],
      createdAt: skill.createdAt || new Date().toISOString(),
    };
    const idx = this.db.skills.findIndex((s) => s.id === id);
    if (idx >= 0) this.db.skills[idx] = entry;
    else this.db.skills.unshift(entry);
    this.save();
    return entry;
  }

  deleteSkill(id) {
    this.db.skills = (this.db.skills || []).filter((s) => s.id !== id);
    this.save();
  }

  listCharacters() {
    return this.db.characters;
  }

  upsertCharacter(char) {
    const id = char.id || `char-${uuidv4().slice(0, 8)}`;
    const entry = { ...char, id };
    const idx = this.db.characters.findIndex((c) => c.id === id);
    if (idx >= 0) this.db.characters[idx] = entry;
    else this.db.characters.unshift(entry);
    this.save();
    return entry;
  }

  deleteCharacter(id) {
    this.db.characters = this.db.characters.filter((c) => c.id !== id);
    this.save();
  }

  getProject() {
    return this.db.project;
  }

  saveProject(project) {
    this.db.project = { ...project, updatedAt: new Date().toISOString() };
    this.save();
    return this.db.project;
  }

  getLlmConfig() {
    return (
      this.db.llmConfig || {
        enabled: false,
        providerName: 'DeepSeek / OpenAI 兼容 API',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-chat',
        temperature: 0.7,
        activeAgentSkillIds: [],
      }
    );
  }

  saveLlmConfig(patch) {
    const cur = this.getLlmConfig();
    this.db.llmConfig = {
      ...cur,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return this.db.llmConfig;
  }
}
