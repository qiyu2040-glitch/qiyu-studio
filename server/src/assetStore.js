import { advertisedLimit, videoEntry, videoCapabilities, imageCapabilities } from './modelDuration.js';
import { projectCard, updateProject } from './projectCatalog.js';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';

// Never reuse a saved channel's credentials or custom headers on another origin.
export function guardProviderChange(prev, input) {
  if (!prev?.baseUrl || input.baseUrl == null) return false;
  const value = String(input.baseUrl).trim();
  if (value===prev.baseUrl) return false;
  if (!URL.canParse(value)) throw Error('请填写完整的 API 地址');
  if (URL.canParse(prev.baseUrl) && new URL(prev.baseUrl).origin === new URL(value).origin) return false;
  if (prev.apiKey && !input.clearApiKey && !input.apiKey?.trim()) throw Error('渠道地址已更换，请填写新站的 API Key，不会沿用旧站密钥');
  return true;
}

export class AssetStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.mediaDir = path.join(dataDir, 'media');
    this.exportsDir = path.join(dataDir, 'exports');
    this.autosavesDir = path.join(dataDir, 'autosaves');
    this.dbPath = path.join(dataDir, 'db.json');
    this.autosaveSeq = 0;
    this.snapshotMeta = new Map();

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
        const db = JSON.parse(fs.readFileSync(this.dbPath, 'utf8').replace(/^\uFEFF/, ''));
        if (!db || Array.isArray(db) || typeof db !== 'object' ||
            ['assets','characters','skills','otherProjects','projectTrash','assetTrash','deletedSampleUrls']
              .some(key => db[key] != null && !Array.isArray(db[key]))) throw Error('工程数据库结构不完整');
        return { assets: [], characters: [], ...db };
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
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2), 'utf8');
      fs.renameSync(tmp, this.dbPath);
    } catch (error) {
      if (error.code === 'ENOSPC') throw Error('磁盘空间不足，未保存更改', {cause:error});
      throw error;
    }
  }

  // Use copy-on-write for every changed field, including nested collections.
  commitFields(patch) {
    const previous = this.db;
    this.db = {...previous, ...patch};
    try { this.save(); }
    catch (error) { this.db = previous; throw error; }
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
    return this.addAssets([asset])[0];
  }

  addAssets(assets) {
    const entries = assets.map(asset => {
      const projectId = asset.projectId || this.currentProjectId();
      const owner = projectId === this.currentProjectId() ? this.db.project :
        this.db.otherProjects?.find(p => p.projectId === projectId) || this.db.projectTrash?.find(p => p.projectId === projectId);
      return {
        createdAt: new Date().toISOString(),
        ...asset,
        id: asset.id || 'asset-' + uuidv4().slice(0, 8),
        projectId,
        projectName: asset.projectName || owner?.projectName || owner?.name || '未命名项目',
      };
    });
    if (entries.length) this.commitFields({assets:[...entries].reverse().concat(this.db.assets)});
    return entries;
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
    const updated = {...item, saved: saved !== undefined ? Boolean(saved) : !item.saved};
    this.commitFields({assets: this.db.assets.map(a => a === item ? updated : a)});
    return updated;
  }

  deleteAsset(id) {
    if (!this.db.assets.some(a => a.id === id)) return null;
    return this.deleteAssets([id])[0];
  }

  deleteAssets(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id))
      throw Error('请重新选择资产');
    const selected = new Set(ids);
    const removed = this.db.assets.filter(a => selected.has(a.id));
    if (removed.length !== selected.size) throw Error('资产列表已变化，请刷新后重试');
    const deleted = new Set(this.db.deletedSampleUrls || []);
    for (const a of removed) if (a.url?.startsWith('/media/sample_')) deleted.add(a.url);
    this.commitFields({
      assets: this.db.assets.filter(a => !selected.has(a.id)),
      assetTrash: removed.concat(this.db.assetTrash || []).slice(0,500),
      deletedSampleUrls: [...deleted],
    });
    // Keep files referenced by other projects and autosaves.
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
      this.commitFields({assets: [...additions, ...this.db.assets]});
    }
  }

  listSkills() {
    return this.db.skills || [];
  }

  upsertSkill(skill) {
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
    const next = this.db.skills.slice();
    if (idx >= 0) next[idx] = entry;
    else next.unshift(entry);
    this.commitFields({skills:next});
    return entry;
  }

  deleteSkill(id) {
    this.commitFields({skills:this.db.skills.filter((s) => s.id !== id)});
  }

  listCharacters() {
    return this.db.characters;
  }

  upsertCharacter(char) {
    const id = char.id || `char-${uuidv4().slice(0, 8)}`;
    const entry = { ...char, id };
    const idx = this.db.characters.findIndex((c) => c.id === id);
    const next = this.db.characters.slice();
    if (idx >= 0) next[idx] = entry;
    else next.unshift(entry);
    this.commitFields({characters:next});
    return entry;
  }

  deleteCharacter(id) {
    this.commitFields({characters:this.db.characters.filter((c) => c.id !== id)});
  }

  getProject() {
    return this.db.project ? {saveRevision:'',...this.db.project} : null;
  }

  currentProjectId() {
    return this.db.project?.projectId || 'legacy';
  }

  listProjects() {
    return [projectCard(this.db.project || {}, true), ...(this.db.otherProjects || []).map(p => projectCard(p))];
  }

  changeProject(options) {
    return updateProject(this, options);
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

  checkRevision(expected) {
    // A missing token is a legacy caller. The empty string denotes the first unsaved version.
    if (expected !== undefined && expected !== (this.db.project?.saveRevision || ''))
      throw Error('项目已在其他窗口保存，本窗口的修改仍保留。请先导出本窗口的画布 JSON，再刷新核对。');
  }

  validateGraph(project) {
    const objects = items => Array.isArray(items) && items.every(x => x && typeof x === 'object' && !Array.isArray(x));
    const page = p => objects(p.nodes) && ['edges','groups'].every(k => p[k] === undefined || objects(p[k]));
    if (!project || (project.nodes !== undefined && !page(project)) ||
        (project.canvases !== undefined && (!objects(project.canvases) || !project.canvases.every(page))) ||
        (!project.canvases?.length && !Array.isArray(project.nodes))) {
      throw Error('工程画布或节点结构不完整，已保留原项目');
    }
  }

  prepareProject(project) {
    const {expectedRevision, ...data} = project;
    if (data.projectId && data.projectId !== this.currentProjectId()) throw Error('项目已切换，请刷新页面后再保存');
    this.checkRevision(expectedRevision ?? data.saveRevision);
    this.validateGraph(data);
    return {...data,projectCover:this.db.project?.projectCover,projectId:this.currentProjectId(),saveRevision:uuidv4()};
  }

  saveProject(project) {
    return this.commitProject(this.prepareProject(project));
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
    this.commitFields({autosaveSettings:{
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      intervalMinutes,
      maxFiles,
      customDir: nextCustomDir,
    }});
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
        return { filename, abs, mtimeMs: stat.mtimeMs, sizeBytes: stat.size, stamp: [stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':') };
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
    const cache = this.snapshotMeta;
    const active = new Set(files.map(f => f.abs));
    for (const name of cache.keys()) if (!active.has(name)) cache.delete(name);
    return files.map((f) => {
      const hit = cache.get(f.abs);
      if (hit?.stamp === f.stamp) return structuredClone(hit.meta);
      let meta = {};
      try {
        const parsed = JSON.parse(fs.readFileSync(f.abs, 'utf8'));
        meta = {
          createdAt: parsed.createdAt || new Date(f.mtimeMs).toISOString(),
          pages:(parsed.project?.canvases||[]).slice(0,20).map(c=>{
            const n=c.nodes?.find(n=>n.mediaUrl?.startsWith?.('/media/')&&['image','video'].includes(n.kind));
            return {name:c.name,count:c.nodes?.length||0,cover:n?.mediaUrl,video:n?.kind==='video'};
          }),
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
        if (cache.size < 64 || cache.has(f.abs)) cache.set(f.abs,{stamp:f.stamp,meta:structuredClone({filename:f.filename,sizeKB:Number((f.sizeBytes/1024).toFixed(1)),...meta})});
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

  createAutosaveSnapshot(project, reason = 'auto', preserveHistory=false, conflictCopy=false) {
    const targetDir = this.getAutosavesDir();
    fs.mkdirSync(targetDir, { recursive: true });
    const savedProject = conflictCopy ? {...project,expectedRevision:undefined,saveRevision:undefined} : this.prepareProject(project || {});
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
      projectName: (conflictCopy?'未合并 · ':'')+(savedProject.projectName || '未命名项目'),
      canvasCount: canvases.length || 1,
      nodeCount: totalNodes,
      project: savedProject,
    };
    // An unwritable backup directory must not advance the window's revision.
    fs.writeFileSync(abs, JSON.stringify(payload, null, 2), {encoding:'utf8',flag:'wx'});
    if (!conflictCopy) this.commitProject(savedProject);

    const settings = this.getAutosaveSettings();
    const deleted = preserveHistory?[]:this.pruneAutosaveSnapshots(settings.maxFiles);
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
      saveRevision: savedProject.saveRevision,
      deleted,
      snapshots,
      settings,
      autosavesDir: targetDir,
    };
  }

  restoreAutosaveSnapshot(filename,current) {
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
    if(!Array.isArray(parsed.project.canvases)&&!Array.isArray(parsed.project.nodes))throw Error('快照中没有画布数据');
    this.validateGraph(parsed.project);
    if(current){
      if(!current.projectId||current.projectId!==this.currentProjectId()||!Array.isArray(current.canvases))throw Error('当前项目已变化，恢复已取消');
      this.createAutosaveSnapshot(current,'manual',true);
    }
    const restored = this.saveProject({...parsed.project,projectId:this.currentProjectId(),expectedRevision:this.getProject()?.saveRevision||''});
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
    this.commitFields({cacheSettings:{
      autoClearAfterVideo:
        patch.autoClearAfterVideo !== undefined ? Boolean(patch.autoClearAfterVideo) : cur.autoClearAfterVideo,
      unloadModelsOnClear:
        patch.unloadModelsOnClear !== undefined ? Boolean(patch.unloadModelsOnClear) : cur.unloadModelsOnClear,
    }});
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
    guardProviderChange(cur,patch);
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
    this.commitFields({llmConfig:{
      ...cur,
      ...nextPatch,
      updatedAt: new Date().toISOString(),
    }});
    return this.db.llmConfig;
  }

  getMediaApiConfig() {
    const raw = this.db.mediaApiConfig || {};
    const concurrency = Math.max(1, Math.min(8, Math.round(Number(raw.concurrency || 3))));
    const providers = Array.isArray(raw.providers) ? raw.providers : [];
    return { concurrency, providers };
  }

  getPublicMediaApiConfig() {
    const cfg = this.getMediaApiConfig();
    const maskSecret = (rawVal) => {
      const s = String(rawVal || '').trim();
      if (!s) return '';
      if (s.length >= 10) return `${s.slice(0, 4)}••••${s.slice(-4)}`;
      return '••••••••';
    };
    return {
      concurrency: cfg.concurrency,
      providers: cfg.providers.map((p) => {
        const rawKey = String(p.apiKey || '').trim();
        const rawSecret = String(p.secretKey || '').trim();
        return {
          ...p,
          extraHeaders: undefined,
          apiKey: '',
          secretKey: '',
          videoModels: (p.videoModels || []).map(videoEntry),
          hasApiKey: rawKey.length > 0,
          apiKeyPreview: maskSecret(rawKey),
          hasSecretKey: rawSecret.length > 0,
          secretKeyPreview: maskSecret(rawSecret),
        };
      }),
    };
  }

  setMediaApiConcurrency(value) {
    const cur = this.getMediaApiConfig();
    const concurrency = Math.max(1, Math.min(8, Math.round(Number(value || 3))));
    this.commitFields({mediaApiConfig:{ ...cur, concurrency, updatedAt: new Date().toISOString() }});
    return this.getPublicMediaApiConfig();
  }

  upsertMediaApiProvider(input = {}) {
    const cur = this.getMediaApiConfig();
    const providers = [...cur.providers];
    const existingIdx = input.id ? providers.findIndex((p) => p.id === input.id) : -1;
    const prev = existingIdx >= 0 ? providers[existingIdx] : null;
    const id = prev?.id || (input.id && String(input.id).trim()) || `prov-${uuidv4().slice(0, 8)}`;

    const changedOrigin = guardProviderChange(prev,input);
    const nextKey = input.clearApiKey
      ? ''
      : typeof input.apiKey === 'string' && input.apiKey.trim()
        ? input.apiKey.trim()
        : prev?.apiKey || '';
    const nextSecret = input.clearSecretKey
      ? ''
      : typeof input.secretKey === 'string' && input.secretKey.trim()
        ? input.secretKey.trim()
        : changedOrigin ? '' : prev?.secretKey || '';

    const normalizeModels = (arr) =>
      (Array.isArray(arr) ? arr : [])
        .map((m) =>
          typeof m === 'string'
            ? { id: m.trim(), label: m.trim() }
            : { id: String(m?.id || '').trim(), label: String(m?.label || m?.id || '').trim() }
        )
        .filter((m) => m.id);

    const resetFormat = changedOrigin || (input.protocol != null && input.protocol !== prev?.protocol);
    const rawVideoFormat = input.videoFormat ?? (resetFormat ? undefined : prev?.videoFormat);
    const legacyHappyWan = (input.happyWanFormat ?? (resetFormat ? 'auto' : prev?.happyWanFormat)) === 'images' ? 'images' : 'auto';
    const videoFormat = ['multipart', 'json_images', 'images', 'legacy_frames'].includes(rawVideoFormat)
      ? rawVideoFormat
      : 'auto';
    const rawRelayStyle = input.relayStyle !== undefined ? input.relayStyle : (resetFormat ? undefined : prev?.relayStyle);
    const relayStyle = ['newapi', 'tokengo'].includes(rawRelayStyle) ? rawRelayStyle : undefined;

    const entriesById = arr => new Map((Array.isArray(arr) ? arr : []).map(m => [m?.id?.trim?.(), m]));
    const imageInfo = entriesById(input.imageModels);
    const videoInfo = entriesById(input.videoModels);
    const record = {
      id,
      name: String(input.name || prev?.name || '未命名商业 API').trim(),
      protocol: String(input.protocol || prev?.protocol || 'openai_compat').trim(),
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : prev?.enabled ?? true,
      baseUrl: String(input.baseUrl ?? prev?.baseUrl ?? '').trim().replace(/\/+$/, ''),
      happyWanFormat: videoFormat === 'images' ? 'images' : videoFormat === 'auto' ? legacyHappyWan : 'auto',
      videoFormat,
      ...(relayStyle ? { relayStyle } : {}),
      apiKey: nextKey,
      secretKey: nextSecret,
      imageModels: input.imageModels !== undefined ? normalizeModels(input.imageModels).map(model => {
        const entry = imageInfo.get(model.id);
        return { ...model, ...imageCapabilities(entry) };
      }) : prev?.imageModels || [],
      videoModels: input.videoModels !== undefined ? normalizeModels(input.videoModels).map(model => {
        const entry = videoInfo.get(model.id);
        const maxDurationSec = advertisedLimit(entry);
        return {...model,...videoCapabilities(entry),...(maxDurationSec?{maxDurationSec}:{})};
      }) : prev?.videoModels || [],
      extraHeaders:
        input.extraHeaders && typeof input.extraHeaders === 'object' && !Array.isArray(input.extraHeaders)
          ? input.extraHeaders
          : changedOrigin ? {} : prev?.extraHeaders || {},
      updatedAt: new Date().toISOString(),
    };

    if (existingIdx >= 0) providers[existingIdx] = record;
    else providers.push(record);

    this.commitFields({mediaApiConfig:{ ...cur, providers, updatedAt: new Date().toISOString() }});
    return { provider: this.getPublicMediaApiConfig().providers.find((p) => p.id === id), config: this.getPublicMediaApiConfig() };
  }

  deleteMediaApiProvider(id) {
    const cur = this.getMediaApiConfig();
    const providers = cur.providers.filter((p) => p.id !== id);
    this.commitFields({mediaApiConfig:{ ...cur, providers, updatedAt: new Date().toISOString() }});
    return this.getPublicMediaApiConfig();
  }
}
