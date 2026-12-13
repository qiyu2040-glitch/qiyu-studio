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

gallery = base / 'Qiyu-Gallery.zip'
gallery_digest = 'c4b358213ccad1fd5aaa7dfdbe4832179b04f326ef0143903534fc2a00949821'
if draft and gallery.name not in remote:
    chunks = sorted((int(x[1]), int(x[2] or 0), x[0]) for n in remote
                    if (x := re.fullmatch(r'(?:Gallery\.|Partial-)(\d{3})(?:-(\d+))?',n)))
    def fetch(part):
        name = part[2]
        return download(assets / name, remote[name]['digest'][7:])
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(6) as pool, gallery.open('wb') as out:
        for part in pool.map(fetch, chunks):
            with part.open('rb') as f:
                shutil.copyfileobj(f,out)
download(gallery, gallery_digest)
publish(gallery)
expr = download(assets/'Qiyu-Expr-Pack.zip','021a5ab6669103f2e718a157849d71f129fb4950fa8182933e5e8a152fb47c0f')
deps = download(assets/'Qiyu-Dependencies.zip','d912c5d89bdd21ddb9ef343d67da2fb4f41b5e76a845cc709096c39fd2783ac5')
py = download(assets/'Qiyu-Python.zip','3b69ae51be8c436aee2f695d4668eaf7eff4d432ba77794ccf9843722eb0d58d')
ff = download(base/'ffmpeg.zip','b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
              'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip')
node = download(base/'node.exe','b3094d0b49f9ad602262a9921551737bb97637c05dd357a06ae98188d7290aa3',
                'https://nodejs.org/dist/v24.16.0/win-x64/node.exe')
license_file = download(base/'node-LICENSE.txt','4573185d56580da2b890ba34a85a409257640f1c5632eade4300137266194d18',
                        None if 'node-LICENSE.txt' in remote else 'https://raw.githubusercontent.com/nodejs/node/v24.16.0/LICENSE')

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
    for file, dest in [(node,'node.exe'),(license_file,'node-LICENSE.txt'),(deps,'dependencies.zip')]:
        name = 'runtime/' + dest
        files[name] = add(z,name,file.read_bytes())
    with ZipFile(py) as p:
        for member in sorted(p.namelist()):
            if member.endswith('/'):
                continue
            name = 'runtime/python/' + member
            files[name] = add(z,name,p.read(member))
    with ZipFile(ff) as f:
        for member in ['bin/ffmpeg.exe','bin/ffprobe.exe','LICENSE','README.txt']:
            name = 'runtime/ffmpeg/' + member
            files[name] = add(z,name,f.read('ffmpeg-9.1-essentials_build/' + member))
    add(z,'runtime/release.json',json.dumps(dict(version=version,sha256=sha(deps),files=files)).encode())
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
