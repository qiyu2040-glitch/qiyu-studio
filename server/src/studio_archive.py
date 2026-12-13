"""Bounded project archives and offline ComfyUI extension staging."""
import os, sys, json, zipfile, re, shutil, stat, uuid, subprocess
from pathlib import Path
from importlib import metadata

PROTECTED_PACKAGES = {
    'torch', 'torchvision', 'torchaudio', 'numpy', 'pillow', 'aiohttp',
    'comfy', 'comfyui', 'pip', 'setuptools', 'wheel', 'safetensors',
    'transformers', 'accelerate', 'einops', 'scipy', 'tqdm', 'pyyaml',
    'packaging', 'requests', 'urllib3', 'typing-extensions', 'pydantic',
}

def norm_pkg(name):
    return re.sub(r'[-_.]+', '-', str(name or '').strip()).lower()

def snapshot_packages():
    snap = {}
    for dist in metadata.distributions():
        pkg_name = dist.metadata.get('Name') if dist.metadata else None
        if pkg_name:
            snap[norm_pkg(pkg_name)] = str(dist.version or '')
    return snap

def parse_requirement_names(z, root, files):
    req_file = root + 'requirements.txt'
    if req_file not in files:
        return []
    names = []
    seen = set()
    try:
        from packaging.requirements import Requirement
    except ImportError:
        Requirement = None
    for row in z.read(req_file).decode('utf-8-sig', 'replace').splitlines()[:200]:
        row = row.partition('#')[0].strip()
        if not row or row.startswith(('-', 'git+', 'http://', 'https://')):
            continue
        pkg = None
        if Requirement is not None:
            try:
                req = Requirement(row)
                if req.marker and not req.marker.evaluate():
                    continue
                pkg = norm_pkg(req.name)
            except Exception:
                pkg = None
        if not pkg:
            m = re.match(r'^([A-Za-z0-9][A-Za-z0-9._-]*)', row)
            if m:
                pkg = norm_pkg(m.group(1))
        if pkg and pkg not in seen:
            seen.add(pkg)
            names.append(pkg)
    return names

def output(data):
    print(json.dumps(data,ensure_ascii=True))

def check(z):
    entries=z.infolist()
    if len(entries)>20000 or sum(f.file_size for f in entries)>16*1024**3:
        raise ValueError("Archive exceeds limits")
    seen=set()
    for f in entries:
        parts=f.filename.rstrip('/').split('/')
        if (any(p in ('','.','..') or p.endswith((' ','.')) or re.search(r'[\\:*?"<>|\x00-\x1f]',p)
                or re.match(r'^(con|prn|aux|nul|com\d|lpt\d)(\.|$)',p,re.I) for p in parts)
            or stat.S_ISLNK(f.external_attr>>16) or f.filename.lower() in seen):
            raise ValueError("Invalid archive member")
        seen.add(f.filename.lower())

def extract(z,name,path):
    path.parent.mkdir(parents=True,exist_ok=True)
    with z.open(name) as src, path.open('xb') as dest:
        shutil.copyfileobj(src,dest,1024*1024)

def project(mode,tmp,archive):
    if mode=='export':
        with zipfile.ZipFile(archive,'x',allowZip64=True) as z:
            z.write(tmp/'project.json','project.json')
            for i,filename in enumerate(json.loads((tmp/'files.json').read_text('utf8'))):
                z.write(filename,'media/'+str(i))
        return
    with zipfile.ZipFile(archive) as z:
        check(z)
        if z.getinfo('project.json').file_size>100*1024**2: raise ValueError("Manifest too large")
        extract(z,'project.json',tmp/'project.json')
        for f in z.namelist():
            if re.fullmatch(r'media/\d+',f): extract(z,f,tmp/f)

def inspect_plugin(z):
    check(z)
    if sum(f.file_size for f in z.infolist())>500*1024**2: raise ValueError("Plugin too large")
    files=[s for s in z.namelist() if not s.endswith('/')]
    roots=[s[:-11] for s in files if s.endswith('__init__.py') and s.count('/')<=1]
    root='' if '' in roots else roots[0] if len(roots)==1 else None
    if root is None or any(not f.startswith(root) for f in files): raise ValueError('Expected one plugin with __init__.py')
    notes=[]
    try:
        from packaging.requirements import Requirement
    except ImportError:
        Requirement=None
    if root+'requirements.txt' in files:
        for row in z.read(root+'requirements.txt').decode('utf-8-sig','replace').splitlines()[:150]:
            row=row.partition('#')[0].strip()
            if not row: continue
            try:
                req=Requirement(row)
                if req.marker and not req.marker.evaluate(): continue
                try: v=metadata.version(req.name)
                except metadata.PackageNotFoundError: v=None
                notes.append(str(req.name)+str(req.specifier)+' · '+('未安装' if not v else v+(' 兼容' if v in req.specifier else ' 不兼容')))
            except Exception:
                notes.append('请人工检查依赖 '+row.split('://')[0][:50])
    if root+'pyproject.toml' in files:
        try:
            import tomllib
            from packaging.specifiers import SpecifierSet
            v=tomllib.loads(z.read(root+'pyproject.toml').decode('utf8')).get('project',{}).get('requires-python')
            if v: notes.append('Python '+v+(' 兼容' if sys.version.split()[0] in SpecifierSet(v) else ' 不兼容'))
        except Exception: notes.append('请人工检查 pyproject.toml')
    return root,files,notes

def plugin(mode,base,archive,name,cleanup_flag='0'):
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,85}',name): raise ValueError("Invalid plugin name")
    nodes=base/'custom_nodes'
    target=nodes/name
    if not nodes.is_dir() or nodes.resolve()!=nodes.absolute() or target.resolve()!=target.absolute(): raise ValueError('Invalid plugin directory')
    backups=base/'.qiyu-rollback'/name
    if backups.resolve()!=backups.absolute(): raise ValueError('Invalid backup directory')
    if mode=='rollback':
        versions=sorted(backups.glob('*/previous'),reverse=True)
        if not versions: raise ValueError("No plugin backup")
        prev=versions[0]
        if prev.resolve()!=prev.absolute(): raise ValueError('Invalid backup')
        if target.exists(): target.rename(prev.parent/('retired-'+uuid.uuid4().hex))
        try:
            if prev.is_dir(): prev.rename(target)
            else: prev.rename(prev.parent/'restored-empty')
        except Exception:
            retired=next(prev.parent.glob('retired-*'),None)
            if retired: retired.rename(target)
            raise
        snap_file = prev.parent / 'pip-snapshot.json'
        meta_file = prev.parent / 'meta.json'
        python_diff = {
            'hasSnapshot': False,
            'added': [],
            'changed': [],
            'removed': [],
            'pluginAdded': [],
            'uninstallCommand': '',
            'uninstalled': [],
            'cleanupOk': None,
        }
        if snap_file.is_file():
            try:
                before_snap = json.loads(snap_file.read_text('utf8'))
                req_set = set()
                if meta_file.is_file():
                    meta_obj = json.loads(meta_file.read_text('utf8'))
                    req_set = {norm_pkg(x) for x in (meta_obj.get('requirements') or []) if x}
                curr_snap = snapshot_packages()
                added = [{'name': k, 'version': v} for k, v in sorted(curr_snap.items()) if k not in before_snap]
                changed = [
                    {'name': k, 'before': before_snap[k], 'after': v}
                    for k, v in sorted(curr_snap.items())
                    if k in before_snap and before_snap[k] != v
                ]
                removed = [{'name': k, 'version': v} for k, v in sorted(before_snap.items()) if k not in curr_snap]
                plugin_added = [
                    item['name']
                    for item in added
                    if item['name'] in req_set and item['name'] not in PROTECTED_PACKAGES
                ]
                uninstall_cmd = (
                    f'"{sys.executable}" -m pip uninstall -y ' + ' '.join(plugin_added)
                    if plugin_added else ''
                )
                uninstalled = []
                cleanup_ok = None
                if str(cleanup_flag) in ('1', 'true', 'True') and plugin_added:
                    proc = subprocess.run(
                        [sys.executable, '-m', 'pip', 'uninstall', '-y', *plugin_added],
                        capture_output=True, text=True, timeout=180
                    )
                    cleanup_ok = (proc.returncode == 0)
                    if cleanup_ok:
                        uninstalled = list(plugin_added)
                python_diff = {
                    'hasSnapshot': True,
                    'added': added[:100],
                    'changed': changed[:100],
                    'removed': removed[:100],
                    'pluginAdded': plugin_added,
                    'uninstallCommand': uninstall_cmd,
                    'uninstalled': uninstalled,
                    'cleanupOk': cleanup_ok,
                }
            except Exception:
                pass
        msg = '已回滚插件目录，重新启动 ComfyUI 后生效'
        if python_diff['uninstalled']:
            msg += '；已安全卸载插件新增包：' + '、'.join(python_diff['uninstalled'])
        elif python_diff['pluginAdded']:
            msg += '；检测到本插件新增 Python 包：' + '、'.join(python_diff['pluginAdded']) + '（可按建议命令或勾选清理）'
        elif python_diff['hasSnapshot']:
            msg += '；Python 依赖环境与安装前快照一致'
        output({'message': msg, 'pythonDiff': python_diff})
        return
    with zipfile.ZipFile(archive) as z:
        root,files,notes=inspect_plugin(z)
        if mode=='inspect':
            output({'files':len(files),'exists':target.exists(),'notes':notes,'python':sys.version.split()[0]})
            return
        import time
        step=backups/str(time.time_ns())
        stage=step/'stage'
        for f in files: extract(z,f,stage/f[len(root):])
        pip_snap = snapshot_packages()
        req_names = parse_requirement_names(z, root, files)
        (step / 'pip-snapshot.json').write_text(json.dumps(pip_snap, ensure_ascii=True), encoding='utf8')
        (step / 'meta.json').write_text(
            json.dumps({'plugin': name, 'requirements': req_names, 'python': sys.version.split()[0], 'installedAt': time.time()}, ensure_ascii=True),
            encoding='utf8'
        )
        prev=step/'previous'
        if target.is_dir(): target.rename(prev)
        else: prev.touch(exist_ok=False)
        try: stage.rename(target)
        except Exception:
            if prev.is_dir(): prev.rename(target)
            else: prev.unlink()
            raise
        output({
            'message':'插件已安装并记录 Python 依赖快照。请检查依赖，重新启动 ComfyUI 后生效',
            'snapshotCount': len(pip_snap),
            'requirements': req_names,
        })

if __name__=='__main__':
    mode,root,archive,*rest=sys.argv[1:]
    if mode in ('import','export'): project(mode,Path(root),archive)
    else: plugin(mode,Path(root),archive,*rest)
