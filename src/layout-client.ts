import { objectStore } from './shared/indexed-db';
import ELK from 'elkjs/lib/elk-api';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import {layoutWithElk,LAYOUT_SIGNATURE} from './elk-layout';
import {spatialLayout} from './spatial-layout';
import {cachedLayout} from './layout-cache';
import type {LayoutStore} from './layout-cache';
import type {Graph} from './types';

// Geometry only. Bounded to the 24 most recently written structural layouts.
const transaction = objectStore('uml-plane-layouts', 'layouts', 'key');
const store: LayoutStore = {
  async get(key) {
    const row = await transaction('readonly', table => table.get(key));
    return row?.value;
  },
  async set(key, value) {
    await transaction('readwrite', table => {
      const put = table.put({key, value, written: Date.now()});
      const rows = table.getAll();
      rows.onsuccess = () => {
        const sorted = rows.result.sort((a,b) => b.written - a.written);
        for (const row of sorted.slice(24)) table.delete(row.key);
      };
      return put;
    });
  },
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
