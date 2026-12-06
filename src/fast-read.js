'use strict';
const fs=require('fs');
const path=require('path');

const MAX_CONCURRENCY=2;
const DEFAULT_TIMEOUT_MS=3000;
let active=0;
const waiters=[];

function acquire(){
 if(active<MAX_CONCURRENCY){active++;return Promise.resolve();}
 return new Promise(resolve=>waiters.push(resolve));
}
function release(){
 if(waiters.length){const next=waiters.shift();next();}
 else active=Math.max(0,active-1);
}

function withTimeout(promise,ms,label){
 if(!ms||ms<=0)return promise;
 let timer;
 return Promise.race([
  promise,
  new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(new Error(`读取超时（${label||'文件'}可能正在从 iCloud 同步）`)),ms);
  })
 ]).finally(()=>clearTimeout(timer));
}

/**
 * Bounded, timeout-guarded vault file reader.
 * - Caps concurrent local fs reads at MAX_CONCURRENCY (2) so libuv's 4-thread pool
 *   is never saturated by macOS iCloud downloads.
 * - Detects macOS iCloud dataless/evicted files (blocks === 0 && size > 0);
 *   when options.skipEvicted is true, returns null immediately without stalling.
 * - Enforces a timeout (default 3000ms) and does NOT fall back to vault.cachedRead
 *   on timeout/eviction stalls (which would block a second time).
 */
async function fastRead(vault,file,options={}){
 if(!file)return '';
 const timeoutMs=options.timeoutMs??DEFAULT_TIMEOUT_MS;
 const skipEvicted=!!options.skipEvicted;
 const basePath=typeof vault?.adapter?.getBasePath==='function'?vault.adapter.getBasePath():vault?.adapter?.basePath;

 if(basePath&&typeof file.path==='string'&&!file.path.includes('..')){
  const fullPath=path.join(basePath,file.path);
  await acquire();
  try{
   let st;
   try{
    st=await withTimeout(fs.promises.stat(fullPath),timeoutMs,file.path);
   }catch(e){
    if(e&&e.code==='ENOENT'){st=null;}
    else throw e;
   }
   if(st){
    if(skipEvicted&&st.blocks===0&&st.size>0)return null;
    return await withTimeout(fs.promises.readFile(fullPath,'utf8'),timeoutMs,file.path);
   }
  }finally{
   release();
  }
 }

 const fallback=typeof vault?.cachedRead==='function'?()=>vault.cachedRead(file):()=>vault.read(file);
 return withTimeout(Promise.resolve().then(fallback),timeoutMs,file.path);
}

module.exports={fastRead,withTimeout};
