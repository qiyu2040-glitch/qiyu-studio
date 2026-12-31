"""Build Windows archives from clean tracked sources. CI only writes to the selected draft."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

base = Path(sys.argv[1]).resolve()
base.mkdir(parents=True, exist_ok=True)
assets = base / 'assets'
assets.mkdir(exist_ok=True)
version = json.loads(Path('package.json').read_text('utf8'))['version']
draft = os.getenv('QIYU_DRAFT')
remote = {}
repo = 'qiyu2040-glitch/qiyu-studio'
api = 'https://api.github.com/repos/' + repo + '/releases/'
if draft:
    import requests
    assert draft.isdecimal() and os.environ['GITHUB_REPOSITORY'] == repo
    headers = {'Authorization': 'Bearer ' + os.environ['GH_TOKEN']}
    def get(url):
        r = requests.get(url, headers=headers, timeout=40)
        r.raise_for_status()
        return r.json()
    release = get(api + draft)
    assert release['draft'] and release['tag_name'] == 'v' + version
    for i in range(1, 10):
        page = get(api + draft + '/assets?per_page=100&page=' + str(i))
        remote.update({x['name']: x for x in page if x['state'] == 'uploaded'})
        if len(page) < 100:
            break

def sha(file):
    with open(file, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def download(file, expected, url=None):
    if not file.exists() and draft:
        if not url:
            item = remote[file.name]
            assert item['digest'] == 'sha256:' + expected
            url = api + 'assets/' + str(item['id'])
            auth = {**headers, 'Accept': 'application/octet-stream'}
        else:
            auth = {}
        for attempt in range(4):
            try:
                with requests.get(url, headers=auth, stream=True, timeout=100) as response:
                    response.raise_for_status()
                    with file.open('wb') as dest:
                        for block in response.iter_content(1024*1024):
                            dest.write(block)
                if sha(file) == expected:
                    break
            except requests.RequestException:
                pass
            time.sleep(3)
    if not file.is_file() or sha(file) != expected:
        raise RuntimeError('Missing or damaged component: ' + file.name)
    return file

def publish(file):
    digest = sha(file)
    print(file.name, file.stat().st_size, digest, flush=True)
    if not draft:
        return
    if file.name in remote:
        if remote[file.name]['digest'] != 'sha256:' + digest:
            raise ValueError('Conflicting draft asset: ' + file.name)
        return
    with file.open('rb') as f:
        res = requests.post('https://uploads.github.com/repos/' + repo + '/releases/' + draft + '/assets',
                            params={'name':file.name}, data=f, timeout=600,
                            headers={**headers,'Content-Type':'application/octet-stream'})
    res.raise_for_status()
    assert res.json()['digest'] == 'sha256:' + digest

# Reuse only the published, digest-pinned data and Windows runtime from 2.1.
# Program files and frontend bundles are always built from the current checkout.
previous = f'https://github.com/{repo}/releases/download/v2.1.0/'
gallery = download(base / 'Qiyu-Gallery.zip',
                   'c4b358213ccad1fd5aaa7dfdbe4832179b04f326ef0143903534fc2a00949821',
                   previous + 'Qiyu-Gallery.zip')
expr = download(assets / 'Qiyu-Expr-Pack.zip',
                '021a5ab6669103f2e718a157849d71f129fb4950fa8182933e5e8a152fb47c0f',
                previous + 'Qiyu-Expr-Pack.zip')
runtime = download(base / 'windows-runtime-source.zip',
                   '12a1b422a9428eeb713d79846c24d5c9ab0bb8e4f3d540885a7ee72d2b60bacf',
                   previous + 'Qiyu-Studio-Windows.zip')
publish(gallery)
publish(expr)

def add(z, name, data, compress=True):
    from zipfile import ZipInfo
    info = ZipInfo(name)
    info.create_system = 0
    info.external_attr = 32
    z.writestr(info, data, compress_type=ZIP_DEFLATED if compress else ZIP_STORED, compresslevel=5)
    return hashlib.sha256(data).hexdigest()

setup = base/'Qiyu-Setup.zip'
with ZipFile(setup,'w') as z:
    for name in ['安装或升级到指定目录.cmd','scripts/Maintain-Studio.ps1']:
        add(z, name, Path(name).read_bytes())
publish(setup)
core = base/'Qiyu-Studio-Windows.zip'
files = {}
tracked = subprocess.check_output(['git','ls-files','-z']).decode('utf8').split('\0')
assert Path('web/dist/index.html').is_file()
with ZipFile(core,'w') as z:
    for name in sorted(set(tracked) | {p.as_posix() for p in Path('web/dist').rglob('*') if p.is_file()}):
        if not name or name.startswith('.github/') or name == 'scripts/package_release.py':
            continue
        if re.search(r'(^|/)(node_modules/|\.env$|\.git/)|^server/data/|^runtime/', name):
            raise ValueError(name)
        digest = add(z, name, Path(name).read_bytes())
        if not name.startswith(('workflows/','skills/','.git')):
            files[name] = digest
    with ZipFile(runtime) as source:
        for name in sorted(source.namelist()):
            if name in ('runtime/node.exe','runtime/node-LICENSE.txt','runtime/dependencies.zip') or name.startswith(('runtime/python/','runtime/ffmpeg/')):
                if name.endswith('/') or '..' in name.split('/'):
                    raise ValueError(name)
                files[name] = add(z,name,source.read(name))
    for name in ('node.exe','node-LICENSE.txt','python/python.exe','ffmpeg/bin/ffmpeg.exe','ffmpeg/bin/ffprobe.exe'):
        assert 'runtime/' + name in files, name
    deps_sha = files['runtime/dependencies.zip']
    add(z,'runtime/release.json',json.dumps(dict(version=version,sha256=deps_sha,files=files)).encode())
publish(core)
full = base/('Qiyu-Studio-v'+version+'-Win-x64-Full.zip')
shutil.copyfile(core,full)
with ZipFile(full,'a') as z, ZipFile(gallery) as g:
    for member in g.namelist():
        if not member.endswith('/'):
            assert re.fullmatch(r'index\.json|[0-9a-f]{2}/[0-9a-f]{64}\.(?:webp|png|jpg)',member), member
            add(z,'assets/gallery/'+member,g.read(member),member.endswith('.json'))
    add(z,'assets/'+expr.name,expr.read_bytes(),False)
with ZipFile(full) as z:
    assert z.testzip() is None
publish(full)
sums = base/'SHA256SUMS.txt'
sums.write_text(''.join(sha(f)+'  '+f.name+'\n' for f in [full,core,setup,gallery,expr]),encoding='ascii',newline='\n')
publish(sums)
