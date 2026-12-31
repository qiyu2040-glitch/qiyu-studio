import {useEffect,useRef,useState} from 'react';
import type {Board} from '../../data/storyTools';

export type Revision={id:string;created:number;title:string;board:Board};
export function localScope(project:string,canvas:string,script:string){
  return 'qiyu.story.v1.'+JSON.stringify([project,canvas,script]);
}
export function readLocal<T>(key:string,fallback:T){
  try{const saved=localStorage.getItem(key);return saved?JSON.parse(saved) as T:fallback}catch{return fallback}
}
export function writeLocal(key:string,value:unknown){
  try{
    if(value===undefined)localStorage.removeItem(key);
    else localStorage.setItem(key,JSON.stringify(value));
    return true;
  }catch{return false}
}

// Small, text-only form drafts. Flush even on immediate close or desktop reload.
export function useFormDraft(key:string|undefined,value:unknown){
  const [failed,setFailed]=useState(false);
  const saved=useRef(JSON.stringify(value));
  const dirty=useRef(false);
  const latest=useRef(value);
  const retired=useRef(false);
  const encoded=JSON.stringify(value);
  useEffect(()=>{
    if(!key||saved.current===encoded)return;
    saved.current=encoded;
    dirty.current=true;
    latest.current=value;
    const flush=()=>{
      if(retired.current||!dirty.current)return;
      dirty.current=!writeLocal(key,latest.current);
      setFailed(dirty.current);
    };
    const timer=setTimeout(flush,350);
    window.addEventListener('pagehide',flush);
    return ()=>{clearTimeout(timer);window.removeEventListener('pagehide',flush)};
  },[encoded,key]);
  useEffect(()=>()=>{
    if(key&&dirty.current&&!retired.current)writeLocal(key,latest.current);
  },[key]);
  return {failed,clear:()=>{retired.current=true;if(key)writeLocal(key,undefined)}};
}

let database:Promise<IDBDatabase>|undefined;
function open(){
  if(!database)database=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('qiyu-story-revisions-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('stories');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  }).catch(error=>{database=undefined;throw error});
  return database;
}
// One read/write transaction prevents overlapping autosaves from dropping a version.
export async function revisions(key:string,save?:{board:Board;title:string}):Promise<Revision[]>{
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('stories',save?'readwrite':'readonly');
    const store=tx.objectStore('stories');
    const req=store.get(key);
    let rows:Revision[]=[];
    req.onsuccess=()=>{
      rows=req.result||[];
      if(!save)return;
      const last=rows[0];
      if(last&&last.title===save.title&&JSON.stringify(last.board)===JSON.stringify(save.board))return;
      rows=[{...save,id:crypto.randomUUID(),created:Date.now()},...rows].slice(0,20);
      store.put(rows,key);
    };
    tx.oncomplete=()=>resolve(rows);
    tx.onabort=()=>reject(tx.error||Error('本地版本保存失败'));
  });
}
