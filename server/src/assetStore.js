import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';

export class AssetStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.mediaDir = path.join(dataDir, 'media');
    this.exportsDir = path.join(dataDir, 'exports');
    this.autosavesDir = path.join(dataDir, 'autosaves');
    this.dbPath = path.join(dataDir, 'db.json');
    this.autosaveSeq = 0;

    fs.mkdirSync(this.mediaDir, { recursive: true });
    fs.mkdirSync(this.exportsDir, { recursive: true });
    fs.mkdirSync(this.autosavesDir, { recursive: true });

    this.db = this.load();
    if (!Array.isArray(this.db.skills)) this.db.skills = [];
    if (!Array.isArray(this.db.deletedSampleUrls)) this.db.deletedSampleUrls = [];
    this.seedExistingMiniMaxSamples();
  }

  load() {
    if (fs.existsSync(this.dbPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.dbPath, 'utf8').replace(/^\uFEFF/, ''));
      } catch {
        throw new Error('无法读取工程数据库，已停止写入以保留原文件：' + this.dbPath);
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
    const tmp = this.dbPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2), 'utf8');
    fs.renameSync(tmp, this.dbPath);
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

  isInsideDir(targetPath, rootDir) {
    const resolvedRoot = path.resolve(rootDir);
    const resolvedTarget = path.resolve(targetPath);
    const rel = path.relative(resolvedRoot, resolvedTarget);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  resolveMediaPath(urlOrPath) {
    if (!urlOrPath || typeof urlOrPath !== 'string') return null;
    const raw = urlOrPath.trim();
    if (!raw) return null;
    if (raw.startsWith('/media/')) {
      const cleanName = path.basename(raw.split('?')[0]);
      if (!cleanName || cleanName === '.' || cleanName === '..') return null;
      const candidate = path.join(this.mediaDir, cleanName);
      return this.isInsideDir(candidate, this.mediaDir) ? candidate : null;
    }
    if (raw.startsWith('/exports/')) {
      const cleanName = path.basename(raw.split('?')[0]);
      if (!cleanName || cleanName === '.' || cleanName === '..') return null;
      const candidate = path.join(this.exportsDir, cleanName);
      return this.isInsideDir(candidate, this.exportsDir) ? candidate : null;
    }
    // Only permit absolute paths that live strictly inside managed media/exports directories
    const resolved = path.resolve(raw);
    if (
      (this.isInsideDir(resolved, this.mediaDir) || this.isInsideDir(resolved, this.exportsDir)) &&
      fs.existsSync(resolved)
    ) {
      return resolved;
    }
    return null;
  }

  addAsset(asset) {
    const entry = {
      id: asset.id || `asset-${uuidv4().slice(0, 8)}`,
      createdAt: new Date().toISOString(),
      ...asset,
      projectId:asset.projectId||this.currentProjectId(),
      projectName: asset.projectName || this.db.project?.projectName || this.db.project?.name || '未命名项目',
    };
    this.db.assets.unshift(entry);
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
    this.db.assetTrash=[removed,...(this.db.assetTrash||[])].slice(0,500);
    if (removed.url && removed.url.startsWith('/media/sample_')) {
      if (!Array.isArray(this.db.deletedSampleUrls)) this.db.deletedSampleUrls = [];
      if (!this.db.deletedSampleUrls.includes(removed.url)) {
        this.db.deletedSampleUrls.push(removed.url);
      }
    }
    this.save();
    // Canvases and snapshots may still reference this file after removing its library entry.
    return removed;
  }

  importAssets(entries) {
    if (!Array.isArray(entries)) return;
    const urls = new Set(this.db.assets.map(a => a.url));
    const ids = new Set(this.db.assets.map(a => a.id));
    const additions = [];
    for (const a of entries) {
      if (!a?.url || urls.has(a.url)) continue;
      const id = a.id && !ids.has(a.id) ? a.id : 'asset-' + uuidv4();
      additions.push({ ...a, id });
      urls.add(a.url);
      ids.add(id);
    }
    if (additions.length) {
      this.db.assets = [...additions, ...this.db.assets];
      this.save();
    }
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

  currentProjectId() {
    return this.db.project?.projectId || 'legacy';
  }

  listProjects() {
    const current=this.db.project || {};
    return [current,...(this.db.otherProjects || [])].map((p,i)=>({
      id:i===0?this.currentProjectId():p.projectId,
      name:p.projectName || '未命名项目',
      count:p.canvases?.length || 1,
      updatedAt:p.updatedAt,
      active:i===0
    }));
  }

  changeProject({action,id,name,currentId}) {
    if(currentId!==this.currentProjectId()) throw Error('当前项目已改变，请刷新页面');
    const others=[...(this.db.otherProjects||[])];
    const active={...(this.db.project||{nodes:[],edges:[],groups:[]}),projectId:currentId};
    let next;
    if(action==='create'){
      const title=String(name||'').trim();
      if(!title || title.length>80) throw Error('请输入 1 到 80 字项目名');
      if(this.listProjects().some(p=>p.name===title)) throw Error('已有同名项目，请换一个名称');
      next=this.emptyProject(title);
    }else if(action==='switch'){
      const index=others.findIndex(p=>p.projectId===id);
      if(index<0) throw Error('没有找到该项目');
      next=others.splice(index,1)[0];
    }else if(action==='delete'){
      next=others.shift() || this.emptyProject('未命名项目');
    }else throw Error('无效的项目操作');
    if(action!=='delete')others.unshift(active);
    return this.commitProject(next,others,action==='delete'?[active,...(this.db.projectTrash||[])].slice(0,10):this.db.projectTrash);
  }

  emptyProject(projectName){
    const id=uuidv4();
    return {projectId:uuidv4(),projectName,activeCanvasId:id,nodes:[],edges:[],groups:[],
      canvases:[{id,name:'画布 1',nodes:[],edges:[],groups:[],panX:0,panY:0,zoom:1}]};
  }

  commitProject(project,otherProjects=this.db.otherProjects||[],projectTrash=this.db.projectTrash){
    const previous=this.db;
    this.db={...previous,projectTrash,otherProjects,project:{...project,updatedAt:new Date().toISOString()}};
    try{this.save()}catch(err){this.db=previous;throw err}
    return this.db.project;
  }

  saveProject(project) {
    if(project.projectId && project.projectId!==this.currentProjectId()) throw Error('项目已切换，请刷新页面后再保存');
    return this.commitProject({...project,projectId:this.currentProjectId()});
  }

  getAutosavesDir() {
    const rawCustom = String(this.db.autosaveSettings?.customDir || '').trim();
    if (rawCustom) {
      try {
        const resolved = path.resolve(rawCustom);
        fs.mkdirSync(resolved, { recursive: true });
        return resolved;
      } catch {
        // fallback to default directory if custom path became unavailable
      }
    }
    fs.mkdirSync(this.autosavesDir, { recursive: true });
    return this.autosavesDir;
  }

  getAutosaveSettings() {
    const raw = this.db.autosaveSettings || {};
    const rawMin = Number(raw.intervalMinutes);
    const intervalMinutes = [5, 10, 30].includes(rawMin) ? rawMin : 5;
    const rawMax = Number(raw.maxFiles);
    const maxFiles = Number.isFinite(rawMax) ? Math.max(1, Math.min(20, Math.round(rawMax))) : 5;
    const customDir = String(raw.customDir || '').trim();
    return {
      enabled: raw.enabled !== false,
      intervalMinutes,
      maxFiles,
      customDir,
      effectiveDir: this.getAutosavesDir(),
      defaultDir: this.autosavesDir,
    };
  }

  saveAutosaveSettings(patch = {}) {
    const cur = this.getAutosaveSettings();
    const rawMin = patch.intervalMinutes !== undefined ? Number(patch.intervalMinutes) : cur.intervalMinutes;
    const intervalMinutes = [5, 10, 30].includes(rawMin) ? rawMin : cur.intervalMinutes;
    const rawMax = patch.maxFiles !== undefined ? Number(patch.maxFiles) : cur.maxFiles;
    const maxFiles = Number.isFinite(rawMax) ? Math.max(1, Math.min(20, Math.round(rawMax))) : cur.maxFiles;
    let nextCustomDir = cur.customDir;
    if (patch.customDir !== undefined) {
      const rawCleaned = String(patch.customDir || '').trim().replace(/^["']|["']$/g, '');
      const cleaned = /^[A-Za-z]:$/.test(rawCleaned) ? `${rawCleaned}\\` : rawCleaned;
      if (!cleaned) {
        nextCustomDir = '';
      } else {
        const resolved = path.resolve(cleaned);
        try {
          fs.mkdirSync(resolved, { recursive: true });
          // Verify write access cleanly
          const probeFile = path.join(resolved, `.qiyu_write_probe_${Date.now()}.tmp`);
          fs.writeFileSync(probeFile, 'ok', 'utf8');
          fs.rmSync(probeFile, { force: true });
        } catch (err) {
          throw new Error(`无法写入保存目录「${resolved}」: ${err.message}`);
        }
        nextCustomDir = resolved === path.resolve(this.autosavesDir) ? '' : resolved;
      }
    }
    this.db.autosaveSettings = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      intervalMinutes,
      maxFiles,
      customDir: nextCustomDir,
    };
    this.save();
    this.pruneAutosaveSnapshots(maxFiles);
    return this.getAutosaveSettings();
  }

  _listAutosaveFilesAsc() {
    const dir = this.getAutosavesDir();
    if (!fs.existsSync(dir)) return [];
    const entries = fs
      .readdirSync(dir)
      .filter((f) => /^autosave_[a-zA-Z0-9_.-]+\.json$/.test(f))
      .map((filename) => {
        const abs = path.join(dir, filename);
        let stat = null;
        try {
          stat = fs.statSync(abs);
        } catch {
          return null;
        }
        return { filename, abs, mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
      })
      .filter(Boolean);
    // Sort strictly oldest -> newest by filename (contains sortable UTC/local timestamp + seq), tie-breaking by mtimeMs
    entries.sort((a, b) => a.filename.localeCompare(b.filename) || a.mtimeMs - b.mtimeMs);
    return entries;
  }

  pruneAutosaveSnapshots(maxFilesOverride) {
    const limit = maxFilesOverride || this.getAutosaveSettings().maxFiles;
    const files = this._listAutosaveFilesAsc();
    const deleted = [];
    while (files.length > limit) {
      const oldest = files.shift();
      if (!oldest) break;
      try {
        fs.unlinkSync(oldest.abs);
        deleted.push(oldest.filename);
      } catch {
        // ignore deletion race
      }
    }
    return deleted;
  }

  listAutosaveSnapshots() {
    const files = this._listAutosaveFilesAsc().reverse(); // newest first for UI
    return files.map((f) => {
      let meta = {};
      try {
        const parsed = JSON.parse(fs.readFileSync(f.abs, 'utf8'));
        meta = {
          createdAt: parsed.createdAt || new Date(f.mtimeMs).toISOString(),
          reason: parsed.reason || 'auto',
          projectName: parsed.projectName || parsed.project?.projectName || '未命名项目',
          canvasCount:
            typeof parsed.canvasCount === 'number'
              ? parsed.canvasCount
              : Array.isArray(parsed.project?.canvases)
                ? parsed.project.canvases.length
                : 1,
          nodeCount:
            typeof parsed.nodeCount === 'number'
              ? parsed.nodeCount
              : Array.isArray(parsed.project?.nodes)
                ? parsed.project.nodes.length
                : 0,
        };
      } catch {
        meta = {
          createdAt: new Date(f.mtimeMs).toISOString(),
          reason: 'auto',
          projectName: '未命名项目',
          canvasCount: 1,
          nodeCount: 0,
        };
      }
      return {
        filename: f.filename,
        sizeKB: Number((f.sizeBytes / 1024).toFixed(1)),
        ...meta,
      };
    });
  }

  createAutosaveSnapshot(project, reason = 'auto') {
    const targetDir = this.getAutosavesDir();
    fs.mkdirSync(targetDir, { recursive: true });
    const savedProject = this.saveProject(project || {});
    const now = new Date();
    const pad = (n, len = 2) => String(n).padStart(len, '0');
    this.autosaveSeq = (this.autosaveSeq + 1) % 10000;
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}_${pad(now.getMilliseconds(), 3)}_${pad(this.autosaveSeq, 4)}`;
    const filename = `autosave_${stamp}.json`;
    const abs = path.join(targetDir, filename);

    const canvases = Array.isArray(savedProject.canvases) ? savedProject.canvases : [];
    const totalNodes =
      canvases.length > 0
        ? canvases.reduce((acc, c) => acc + (Array.isArray(c.nodes) ? c.nodes.length : 0), 0)
        : Array.isArray(savedProject.nodes)
          ? savedProject.nodes.length
          : 0;

    const payload = {
      version: 1,
      filename,
      createdAt: now.toISOString(),
      reason: reason === 'manual' ? 'manual' : 'auto',
      projectName: savedProject.projectName || '未命名项目',
      canvasCount: canvases.length || 1,
      nodeCount: totalNodes,
      project: savedProject,
    };
    fs.writeFileSync(abs, JSON.stringify(payload, null, 2), 'utf8');

    const settings = this.getAutosaveSettings();
    const deleted = this.pruneAutosaveSnapshots(settings.maxFiles);
    const snapshots = this.listAutosaveSnapshots();
    const snapshot = snapshots.find((s) => s.filename === filename) || {
      filename,
      createdAt: payload.createdAt,
      reason: payload.reason,
      projectName: payload.projectName,
      canvasCount: payload.canvasCount,
      nodeCount: payload.nodeCount,
      sizeKB: Number((Buffer.byteLength(JSON.stringify(payload), 'utf8') / 1024).toFixed(1)),
    };
    return {
      snapshot,
      deleted,
      snapshots,
      settings,
      autosavesDir: targetDir,
    };
  }

  restoreAutosaveSnapshot(filename) {
    const clean = path.basename(String(filename || ''));
    if (!/^autosave_[a-zA-Z0-9_.-]+\.json$/.test(clean)) {
      throw new Error('无效的自动保存文件名');
    }
    const abs = path.join(this.getAutosavesDir(), clean);
    if (!fs.existsSync(abs)) {
      throw new Error('未找到该自动保存备份文件');
    }
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    if (!parsed?.project || typeof parsed.project !== 'object') {
      throw new Error('备份文件内容损坏');
    }
    const restored = this.saveProject({...parsed.project,projectId:this.currentProjectId()});
    return {
      project: restored,
      snapshot: {
        filename: clean,
        createdAt: parsed.createdAt,
        projectName: parsed.projectName || restored.projectName || '未命名项目',
      },
    };
  }

  deleteAutosaveSnapshot(filename) {
    const clean = path.basename(String(filename || ''));
    if (!/^autosave_[a-zA-Z0-9_.-]+\.json$/.test(clean)) {
      throw new Error('无效的自动保存文件名');
    }
    const abs = path.join(this.getAutosavesDir(), clean);
    if (fs.existsSync(abs)) {
      fs.unlinkSync(abs);
    }
    return this.listAutosaveSnapshots();
  }

  getCacheSettings() {
    const raw = this.db.cacheSettings || {};
    return {
      autoClearAfterVideo: raw.autoClearAfterVideo !== false,
      unloadModelsOnClear: Boolean(raw.unloadModelsOnClear ?? this.smallGpu),
    };
  }

  saveCacheSettings(patch = {}) {
    const cur = this.getCacheSettings();
    this.db.cacheSettings = {
      autoClearAfterVideo:
        patch.autoClearAfterVideo !== undefined ? Boolean(patch.autoClearAfterVideo) : cur.autoClearAfterVideo,
      unloadModelsOnClear:
        patch.unloadModelsOnClear !== undefined ? Boolean(patch.unloadModelsOnClear) : cur.unloadModelsOnClear,
    };
    this.save();
    return this.db.cacheSettings;
  }

  getLlmConfig() {
    return (
      this.db.llmConfig || {
        enabled: false,
        providerName: 'DeepSeek V4.1',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-flash',
        temperature: 0.7,
        activeAgentSkillIds: [],
      }
    );
  }

  getPublicLlmConfig() {
    const cfg = this.getLlmConfig();
    const rawKey = String(cfg.apiKey || '').trim();
    const preview =
      rawKey.length >= 10
        ? `${rawKey.slice(0, 4)}••••${rawKey.slice(-4)}`
        : rawKey.length > 0
          ? '••••••••'
          : '';
    return {
      ...cfg,
      apiKey: '',
      hasApiKey: rawKey.length > 0,
      apiKeyPreview: preview,
    };
  }

  saveLlmConfig(patch = {}) {
    const cur = this.getLlmConfig();
    const nextPatch = { ...patch };
    const shouldClearKey = Boolean(nextPatch.clearApiKey);
    delete nextPatch.clearApiKey;
    delete nextPatch.hasApiKey;
    delete nextPatch.apiKeyPreview;
    if (shouldClearKey) {
      nextPatch.apiKey = '';
    } else if (typeof nextPatch.apiKey !== 'string' || !nextPatch.apiKey.trim()) {
      // Preserve saved secret when frontend submits an empty/masked field
      nextPatch.apiKey = cur.apiKey || '';
    } else {
      nextPatch.apiKey = nextPatch.apiKey.trim();
    }
    this.db.llmConfig = {
      ...cur,
      ...nextPatch,
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return this.db.llmConfig;
  }
}
