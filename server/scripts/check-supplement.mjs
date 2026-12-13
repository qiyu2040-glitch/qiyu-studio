import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import assert from 'node:assert/strict'
import {gallery} from '../src/gallery.js'
const root=fs.mkdtempSync(path.join(os.tmpdir(),'qy-supp-'))
fs.mkdirSync(path.join(root,'gallery'))
const row={id:'anime:1',views:[],flags:[],title:'测试',bucket:'二次元'}
fs.writeFileSync(path.join(root,'gallery/index.json'),JSON.stringify({summary:{pictures:0,local:0},entries:[row]}))
const app=express()
app.use(express.json())
gallery(app,{dataDir:root},{})
const server=app.listen(0,'127.0.0.1')
await new Promise(r=>server.once('listening',r))
try{
const url='http://127.0.0.1:'+server.address().port+'/api/v2/gallery'
const get=async()=> (await (await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).json()).items[0]
async function attach(file){
 const b=new FormData()
 b.append('id',row.id)
 if(file)b.append('file',new Blob([file]),'test.png')
 else b.append('remove','yes')
 return (await fetch(url+'/attach',{method:'POST',body:b})).status
}
assert.equal(await attach('fake'),400)
assert.equal((await get()).views.length,0)
for(const background of ['red','green']){
 const img=await sharp({create:{width:800,height:960,channels:3,background}}).png().toBuffer()
 assert.equal(await attach(img),200)
 const item=await get()
 assert(item.personal)
 assert.equal((await sharp(fs.readFileSync(path.join(root,'gallery',item.views[0].thumb.slice(0,2),item.views[0].thumb))).metadata()).width,240)
}
assert.equal(await attach(),200)
assert.equal((await get()).views.length,0)
console.log('PASS supplement, reject fake image, thumbnail, replace, unlink')
}finally{server.close();if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('qy-supp-'))fs.rmSync(root,{recursive:true,force:true,maxRetries:3})}
