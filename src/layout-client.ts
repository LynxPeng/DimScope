import ELK from 'elkjs/lib/elk-api';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import {layoutWithElk,LAYOUT_SIGNATURE} from './elk-layout';
import {spatialLayout} from './spatial-layout';
import {cachedLayout} from './layout-cache';
import type {LayoutStore} from './layout-cache';
import type {Graph} from './types';

// Geometry only. Bounded to the 24 most recently written structural layouts.
function database():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('uml-plane-layouts',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('layouts',{keyPath:'key'});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(new Error('布局缓存暂时被占用'));
  });
}
const store:LayoutStore={
  async get(key){const db=await database();try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction('layouts','readonly'),request=tx.objectStore('layouts').get(key);
    tx.oncomplete=()=>resolve(request.result?.value);tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}},
  async set(key,value){const db=await database();try{await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('layouts','readwrite'),table=tx.objectStore('layouts');
    table.put({key,value,written:Date.now()});
    const request=table.getAll();request.onsuccess=()=>{
      const rows=request.result.sort((a,b)=>b.written-a.written);
      for(const row of rows.slice(24))table.delete(row.key);
    };
    tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}},
};
async function compute(graph:Pick<Graph,'nodes'|'edges'>,planarForce=true){
  let worker:Worker|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  let rejectWorker:(error:Error)=>void=()=>{};
  const failed=new Promise<never>((_,reject)=>{rejectWorker=reject;});
  const engine=new ELK({workerFactory:()=>{
    worker=new Worker(workerUrl);
    worker.addEventListener('error',()=>rejectWorker(new Error('自动布局引擎加载失败，请刷新重试。')));
    worker.addEventListener('messageerror',()=>rejectWorker(new Error('自动布局引擎返回了无效消息。')));
    return worker;
  }});
  try{
    timer=setTimeout(()=>rejectWorker(new Error('自动布局超过 30 秒，请缩小源码范围后重试。')),30000);
    return await Promise.race([layoutWithElk(graph,engine,planarForce),failed]);
  }finally{clearTimeout(timer);worker?.terminate();}
}
export type LayoutMode='elk'|'planar'|'spatial';

export function layoutVersion(mode:LayoutMode){
  return mode==='planar'?LAYOUT_SIGNATURE:`${LAYOUT_SIGNATURE}:${mode==='elk'?'elk':'spatial-1'}`;
}

export function getLayout(project:string,graph:Pick<Graph,'nodes'|'edges'>,mode:LayoutMode='planar'):ReturnType<typeof cachedLayout>{
  if(mode==='planar')return cachedLayout(project,graph,store,compute);
  if(mode==='elk')return cachedLayout(project,graph,store,g=>compute(g,false),layoutVersion(mode));
  return cachedLayout(project,graph,store,async()=>{
    const planar=await getLayout(project,graph,'planar');
    return spatialLayout(planar.layout,graph);
  },layoutVersion(mode));
}
