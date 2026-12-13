"""Index the gallery pack without extracting arbitrary paths or fetching URLs."""
import hashlib
import json
import os
import re
import sys
import uuid
import zipfile
from pathlib import Path

TABLES = ['pose', 'portrait', 'costume', 'costume-shisei', 'costume-anime', 'costume-gia-anime']

def install(archive, dest):
    dest = Path(dest)
    dest.mkdir(parents=True,exist_ok=True)
    run = uuid.uuid4().hex
    with zipfile.ZipFile(archive) as z:
        members = z.infolist()
        if len(members)>30000 or sum(m.file_size for m in members)>4*1024**3 or any(m.file_size>32*1024**2 for m in members):
            raise ValueError('Archive exceeds gallery limits')
        names = set(z.namelist())
        if len(names)!=len(members):
            raise ValueError('Duplicate entries')
        def data(key):
            return json.loads(z.read('data/'+key+'.json').decode('utf-8-sig'))
        tables = {k:data(k+'-zh') for k in TABLES if 'data/'+k+'-zh.json' in names}
        if not tables:
            raise ValueError('Expected data/pose-zh.json, portrait-zh.json or costume-zh.json')
        en = {k:data('i18n/en/'+k) if 'data/i18n/en/'+k+'.json' in names else {} for k in ['poses','terms']}
        paths={}
        def media(key):
            if not key or key not in names:
                return ''
            if key in paths:
                return paths[key]
            b=z.read(key)
            if b.startswith(b'\x89PNG\r\n\x1a\n'):
                ext='png'
            elif b.startswith(b'\xff\xd8\xff'):
                ext='jpg'
            elif b[:4]==b'RIFF' and b[8:12]==b'WEBP':
                ext='webp'
            else:
                raise ValueError('Unknown image format')
            name=hashlib.sha256(b).hexdigest()+'.'+ext
            target=dest/name[:2]/name
            if not target.is_file() or target.stat().st_size!=len(b) or hashlib.sha256(target.read_bytes()).hexdigest()!=name.split('.')[0]:
                target.parent.mkdir(exist_ok=True)
                tmp=target.with_suffix('.'+run+'.tmp')
                tmp.write_bytes(b)
                os.replace(tmp,target)
            paths[key]=name
            return name
        entries=[]
        for source, rows in tables.items():
            for x in rows:
                sid=x['id']
                if not re.fullmatch(r'[\w.-]{1,120}',sid):
                    raise ValueError('Bad record id')
                title=x.get('姿势名称') or x.get('标题') or x.get('服装名称') or sid
                group=x.get('体系') or x.get('分区') or x.get('分类','其他')
                category=x.get('分类') or x.get('发长') or group
                bucket={'pose':'姿势','portrait':'肖像','costume':'穿搭','costume-shisei':'历史服饰'}.get(source,'二次元')
                tags=x.get('标签',[])[:20]
                flags=[k for k in ['精选','热门'] if x.get(k)]
                angle=x.get('角度','')
                family=sid.rsplit('_',1)[0] if source=='pose' else sid
                cn='，'.join(dict.fromkeys(i for i in [title,angle,*tags] if i))
                english=x.get('关键词') or en['poses'].get(family) or en['terms'].get(x.get('发型名称'))
                if angle and english:
                    english+=', '+str(en['terms'].get(angle,angle))
                views=[]
                for v in x.get('views') or [x]:
                    original=media(v.get('原图'))
                    thumb=media(v.get('缩略图'))
                    if original and thumb:
                        views.append(dict(label=v.get('label',angle or '原图'),image=original,thumb=thumb))
                    elif source not in ('costume-anime','costume-gia-anime'):
                        raise ValueError('Missing local reference '+sid)
                if source=='pose':
                    views.append(dict(label='深度图',image=media('img/depth/'+sid+'.webp'),thumb=media('thumbs/depth/'+sid+'.webp')))
                    if not views[-1]['image'] or not views[-1]['thumb']:
                        raise ValueError('Missing depth map '+sid)
                entries.append(dict(id=source+':'+sid,bucket=bucket,group=group,category=category,title=title,angle=angle,
                    views=views,cn=cn,en=english or '',flags=flags,family=family,source=x.get('来源') or ('Shisei / wquguru' if source=='costume-shisei' else source),
                    sensitive=bool(x.get('敏感') or re.search(r'性感|内衣|缠绵',group+category))))
        if not entries or len(entries)>20000 or len(set(x['id'] for x in entries))!=len(entries):
            raise ValueError('Invalid record count or IDs')
        # Each catalog is swapped only after every referenced image has passed CRC and format checks.
        summary=dict(version=run,records=len(entries),local=sum(bool(x['views']) for x in entries),
                     pictures=sum(len(x['views']) for x in entries),files=len(paths))
        tmp=dest/(run+'.tmp')
        tmp.write_text(json.dumps(dict(summary=summary,entries=entries),ensure_ascii=False,separators=(',',':')),encoding='utf8')
        os.replace(tmp,dest/'index.json')
        print(json.dumps(summary))

if __name__=='__main__':
    install(sys.argv[1],sys.argv[2])
