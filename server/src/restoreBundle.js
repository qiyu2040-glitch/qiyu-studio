import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// All validation and merges run against a private copy. There is a single
// synchronous commit, so no other request can observe a half-applied project.
export function restoreBundle(store, skills, bundle, targetId, expectedRevision) {
  const next = Object.create(store);
  next.db = { ...store.db };
  next.save = () => {};
  next.saveProject({ ...bundle.project, projectId:targetId, expectedRevision });
  for (const key of ['characters','workflowSkills','promptSkills','assets']) {
    const items = bundle[key];
    if (items != null && (!Array.isArray(items) || items.some(item => !item || typeof item !== 'object' || Array.isArray(item))))
      throw Error('备份中的 ' + key + ' 结构不正确，原工程未变');
  }
  next.importAssets(bundle.assets);
  for (const c of bundle.characters || []) next.upsertCharacter(c);
  for (const skill of bundle.workflowSkills || []) next.upsertSkill(skill);

  const planned = new Map();
  for (const entry of bundle.promptSkills || []) {
    if (!entry.content) continue;
    if (typeof entry.content !== 'string') throw Error('备份技能内容格式错误');
    const dest = skills.destination(entry).fullPath;
    const key = process.platform === 'win32' ? dest.toLowerCase() : dest;
    if (planned.has(key) && planned.get(key).content !== entry.content)
      throw Error('备份中存在重名技能，请核对后再导入');
    const stat = fs.lstatSync(dest, {throwIfNoEntry:false});
    if (stat && !stat.isFile()) throw Error('技能目标不是普通文件');
    const original = stat && fs.readFileSync(dest);
    if (!original?.equals(Buffer.from(entry.content))) planned.set(key, {dest,content:entry.content,original});
  }

  const changed = [];
  try {
    for (const file of planned.values()) {
      const tmp = path.join(skills.skillsDir, '.' + randomUUID() + '.tmp');
      try {
        fs.writeFileSync(tmp, file.content, {flag:'wx'});
        fs.renameSync(tmp, file.dest);
        changed.push(file);
      } finally { fs.rmSync(tmp, {force:true}); }
    }
    store.commitFields(next.db);
  } catch (error) {
    const failed = [];
    for (const file of changed.reverse()) {
      try {
        if (file.original) fs.writeFileSync(file.dest, file.original);
        else fs.unlinkSync(file.dest);
      } catch { failed.push(path.basename(file.dest)); }
    }
    if (failed.length) throw Error('工程导入失败，需核对这些技能文件：' + failed.join('、'), {cause:error});
    throw error;
  }
}
