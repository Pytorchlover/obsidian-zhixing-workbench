'use strict';
const {execFile}=require('child_process');
const fs=require('fs');
const os=require('os');
const path=require('path');

const ALLOWED_INTERVALS=[2,3,5,10];
const DEFAULT_INTERVAL_SEC=5;
const HISTORY_MAXLEN=60;
const PROBE_MAX_WORKERS=12;
const POLL_MAX_WORKERS=8;
const SSH_CONNECT_TIMEOUT=2;
const SSH_CMD_TIMEOUT=5000;
const VALID_HOST_RE=/^[A-Za-z0-9._-]+$/;
const IPV4_RE=/^\d{1,3}(?:\.\d{1,3}){3}$/;

const SSH_BASE_ARGS=[
 '-o','BatchMode=yes',
 '-o',`ConnectTimeout=${SSH_CONNECT_TIMEOUT}`,
 '-o','ServerAliveInterval=5',
 '-o','ServerAliveCountMax=2',
 '-o','ClearAllForwardings=yes',
 '-o','ControlMaster=auto',
 '-o','ControlPersist=120',
 '-o','ControlPath=/tmp/zd-gpumon-%C'
];

const REMOTE_CMD=[
 'PATH="$PATH:/usr/local/bin:/usr/bin:/usr/local/nvidia/bin";',
 'echo "===HOST===";',
 'hostname;',
 'echo "===GPUS===";',
 'if ! command -v nvidia-smi >/dev/null 2>&1; then echo "__NO_NVIDIA_SMI__"; exit 0; fi;',
 'GPU_OUT=$(nvidia-smi --query-gpu=index,uuid,name,memory.used,memory.total,utilization.gpu,utilization.memory,temperature.gpu,power.draw,power.limit --format=csv,noheader,nounits 2>&1);',
 'if [ $? -ne 0 ]; then printf "__NVIDIA_SMI_ERR__:%s\\n" "$GPU_OUT"; exit 0; fi;',
 'printf "%s\\n" "$GPU_OUT";',
 'echo "===APPS===";',
 'APPS=$(nvidia-smi --query-compute-apps=gpu_uuid,pid,process_name,used_gpu_memory --format=csv,noheader,nounits 2>/dev/null || true);',
 'printf "%s\\n" "$APPS";',
 'echo "===PS===";',
 'PIDS=$(printf "%s\\n" "$APPS" | cut -d, -f2 | tr -d " \\t" | grep -E "^[0-9]+$" | sort -u | paste -sd, -);',
 '[ -n "$PIDS" ] && ps -o pid=,user:32=,args= -p "$PIDS" 2>/dev/null || true'
].join(' ');

function formatHms(ts=Date.now()){
 const d=new Date(ts);
 return [d.getHours(),d.getMinutes(),d.getSeconds()].map(n=>String(n).padStart(2,'0')).join(':');
}

function parseIntSafe(raw,def=0){
 const val=String(raw??'').trim();
 if(!val||['N/A','[N/A]','[NOT SUPPORTED]'].includes(val.toUpperCase()))return def;
 const n=Number(val);
 return Number.isFinite(n)?Math.round(n):def;
}

function parseFloatSafe(raw){
 const val=String(raw??'').trim();
 if(!val||['N/A','[N/A]','[NOT SUPPORTED]'].includes(val.toUpperCase()))return null;
 const n=Number(val);
 return Number.isFinite(n)?Math.round(n*10)/10:null;
}

function shortenGpuName(name){
 let s=String(name||'').trim();
 s=s.replace(/^(?:NVIDIA\s+)?(?:GeForce\s+|Tesla\s+|Quadro\s+)?/i,'');
 s=s.replace(/[- ]?(?:SXM\d*|PCIE|PCIe|HBM\d*\w*)\b/gi,'');
 s=s.replace(/(?<=[A-Za-z0-9])-(?=\d+GB\b)/g,' ');
 s=s.replace(/\s+/g,' ').replace(/^[\s-]+|[\s-]+$/g,'');
 return s||String(name||'').trim();
}

function cleanErrorReason(stderr,code=null){
 const lines=String(stderr||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 for(const line of lines){
  if(/WARNING:\s*REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(line))return 'SSH 主机密钥变更 (known_hosts 冲突)';
  if(/Permission denied/i.test(line))return 'SSH 认证失败 (Permission denied)';
  if(/Connection timed out|Operation timed out/i.test(line))return '连接超时';
  if(/Connection refused/i.test(line))return '连接被拒绝 (Connection refused)';
  if(/No route to host/i.test(line))return '网络不可达 (No route to host)';
  if(/Could not resolve hostname/i.test(line))return '域名无法解析';
 }
 const filtered=lines.filter(l=>!/^[@*]+$/.test(l)&&!/^Warning:\s*Permanently added/i.test(l));
 if(filtered.length)return filtered[0].slice(0,140);
 return code?`SSH 退出码 ${code}`:'连接失败';
}

function parseSshConfigText(text,{readInclude=()=>[],baseDir=''}={}){
 const aliases=[],seen=new Set();
 for(const rawLine of String(text||'').split(/\r?\n/)){
  const line=rawLine.split('#')[0].trim();
  if(!line)continue;
  const match=line.match(/^([A-Za-z0-9_-]+)[\s=]+(.+)$/);
  if(!match)continue;
  const keyword=match[1].toLowerCase(),value=match[2].trim();
  if(keyword==='include'){
   for(const pattern of value.split(/\s+/)){
    for(const incText of readInclude(pattern,baseDir)){
     for(const a of parseSshConfigText(incText,{readInclude,baseDir})){
      if(!seen.has(a)){seen.add(a);aliases.push(a);}
     }
    }
   }
  }else if(keyword==='host'){
   for(let token of value.split(/\s+/)){
    token=token.replace(/^["']|["']$/g,'').trim();
    if(!token||token.startsWith('!')||token.includes('*')||token.includes('?'))continue;
    if(token.toLowerCase()==='github.com')continue;
    if(!VALID_HOST_RE.test(token))continue;
    if(!seen.has(token)){seen.add(token);aliases.push(token);}
   }
  }
 }
 return aliases;
}

function parseSshConfig(configPath=path.join(os.homedir(),'.ssh','config')){
 const visited=new Set();
 function readFile(filePath){
  let resolved;
  try{resolved=fs.realpathSync(filePath);}catch{return [];}
  if(visited.has(resolved))return [];
  visited.add(resolved);
  let text;
  try{text=fs.readFileSync(resolved,'utf8');}catch{return [];}
  return parseSshConfigText(text,{
   baseDir:path.dirname(resolved),
   readInclude(pattern,dir){
    const expanded=pattern.startsWith('~/')?path.join(os.homedir(),pattern.slice(2)):path.isAbsolute(pattern)?pattern:path.join(dir,pattern);
    const parent=path.dirname(expanded),base=path.basename(expanded);
    if(!base.includes('*')&&!base.includes('?')){
     try{return [fs.readFileSync(expanded,'utf8')];}catch{return [];}
    }
    const re=new RegExp('^'+base.replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*').replace(/\?/g,'.')+'$');
    try{
     return fs.readdirSync(parent).filter(name=>re.test(name)).sort().map(name=>{
      const full=path.join(parent,name);
      try{const real=fs.realpathSync(full);if(visited.has(real))return '';visited.add(real);return fs.readFileSync(real,'utf8');}catch{return '';}
     }).filter(Boolean);
    }catch{return [];}
   }
  });
 }
 return readFile(configPath);
}

function parseRemoteOutput(output){
 const sections={HOST:[],GPUS:[],APPS:[],PS:[]};
 let current=null;
 for(const line of String(output||'').split(/\r?\n/)){
  const stripped=line.trim();
  if(stripped==='===HOST===')current='HOST';
  else if(stripped==='===GPUS===')current='GPUS';
  else if(stripped==='===APPS===')current='APPS';
  else if(stripped==='===PS===')current='PS';
  else if(current)sections[current].push(line);
 }
 const hostname=(sections.HOST.map(l=>l.trim()).find(Boolean))||'';
 const gpuLines=sections.GPUS.map(l=>l.trim()).filter(Boolean);
 if(!gpuLines.length)return{kind:'no_gpu',hostname,reason:'未检测到 GPU 输出'};
 if(gpuLines[0]==='__NO_NVIDIA_SMI__')return{kind:'no_gpu',hostname,reason:'未检测到 nvidia-smi'};
 if(gpuLines[0].startsWith('__NVIDIA_SMI_ERR__:')){
  const msg=gpuLines[0].slice('__NVIDIA_SMI_ERR__:'.length).trim()||'nvidia-smi 执行失败';
  return{kind:'no_gpu',hostname,reason:msg.slice(0,160)};
 }
 const psMap=new Map();
 for(const raw of sections.PS){
  const s=raw.trim();if(!s)continue;
  const m=s.match(/^(\d+)\s+(\S+)(?:\s+(.*))?$/);
  if(!m)continue;
  psMap.set(Number(m[1]),{user:m[2],cmd:(m[3]||'').trim()});
 }
 const appsByUuid=new Map();
 for(const raw of sections.APPS){
  const s=raw.trim();if(!s)continue;
  const parts=s.split(',').map(p=>p.trim());
  if(parts.length<4)continue;
  const uuid=parts[0],pid=parseIntSafe(parts[1],-1);
  if(pid<0)continue;
  const memMb=parseIntSafe(parts[parts.length-1],0);
  const procRaw=parts.slice(2,-1).join(',').trim();
  const ps=psMap.get(pid)||{user:'unknown',cmd:''};
  const shortProc=procRaw?path.posix.basename(procRaw.replace(/\\/g,'/')):'unknown';
  if(!appsByUuid.has(uuid))appsByUuid.set(uuid,[]);
  appsByUuid.get(uuid).push({
   pid,
   user:ps.user,
   name:shortProc,
   command:ps.cmd||procRaw||shortProc,
   mem_mb:memMb
  });
 }
 const gpus=[];
 for(const line of gpuLines){
  const parts=line.split(',').map(p=>p.trim());
  if(parts.length<10)continue;
  const index=parseIntSafe(parts[0],-1);
  if(index<0)continue;
  const uuid=parts[1],name=parts[2];
  const memUsed=parseIntSafe(parts[3],0),memTotal=parseIntSafe(parts[4],0);
  const memFree=Math.max(0,memTotal-memUsed);
  const memPct=memTotal>0?Math.round((memUsed/memTotal)*1000)/10:0;
  const utilGpu=parseIntSafe(parts[5],0),utilMem=parseIntSafe(parts[6],0),tempC=parseIntSafe(parts[7],0);
  const powerDraw=parseFloatSafe(parts[8]),powerLimit=parseFloatSafe(parts[9]);
  const procs=(appsByUuid.get(uuid)||[]).slice().sort((a,b)=>(b.mem_mb-a.mem_mb)||(a.pid-b.pid));
  gpus.push({
   index,uuid,name,
   short_name:shortenGpuName(name),
   mem_used_mb:memUsed,
   mem_total_mb:memTotal,
   mem_free_mb:memFree,
   mem_pct:memPct,
   util_gpu:utilGpu,
   util_mem:utilMem,
   temp_c:tempC,
   power_draw_w:powerDraw,
   power_limit_w:powerLimit,
   processes:procs
  });
 }
 if(!gpus.length)return{kind:'no_gpu',hostname,reason:'未解析到有效 GPU 信息'};
 gpus.sort((a,b)=>a.index-b.index);
 return{kind:'online',hostname,gpus};
}

function aliasPriorityKey(alias){
 const isIp=IPV4_RE.test(alias)?1:0;
 const dashes=(alias.match(/[-_]/g)||[]).length;
 return [isIp,alias.length,dashes,alias];
}

function comparePriority(a,b){
 const ka=aliasPriorityKey(a),kb=aliasPriorityKey(b);
 for(let i=0;i<ka.length;i++){
  if(ka[i]<kb[i])return -1;
  if(ka[i]>kb[i])return 1;
 }
 return 0;
}

async function mapLimit(items,limit,fn){
 const results=new Array(items.length);
 let index=0;
 const workers=Array.from({length:Math.min(limit,items.length)},async()=>{
  while(index<items.length){
   const cur=index++;
   results[cur]=await fn(items[cur],cur);
  }
 });
 await Promise.all(workers);
 return results;
}

function defaultProbeHost(alias,timeout=SSH_CMD_TIMEOUT){
 return new Promise(resolve=>{
  const t0=Date.now();
  execFile('ssh',[...SSH_BASE_ARGS,alias,REMOTE_CMD],{timeout,maxBuffer:2*1024*1024},(err,stdout,stderr)=>{
   const latency=Date.now()-t0;
   if(err){
    const timedOut=err.killed||err.signal==='SIGTERM'||/timed out/i.test(err.message||'');
    resolve({
     alias,
     kind:'offline',
     hostname:'',
     reason:timedOut?`连接超时 (${Math.round(timeout/1000)}s)`:cleanErrorReason(stderr||err.message,err.code),
     latency_ms:latency
    });
    return;
   }
   const parsed=parseRemoteOutput(stdout);
   parsed.alias=alias;
   parsed.latency_ms=latency;
   resolve(parsed);
  });
 });
}

function createGpuMonitor({
 sshConfigPath=path.join(os.homedir(),'.ssh','config'),
 probeHost=defaultProbeHost,
 listAliases=()=>parseSshConfig(sshConfigPath),
 now=()=>Date.now()
}={}){
 const listeners=new Set();
 const nodes=new Map();
 const history=new Map();
 let otherHosts=[];
 let totalSshHosts=0;
 let intervalSec=DEFAULT_INTERVAL_SEC;
 let paused=false;
 let scanning=false;
 let polling=false;
 let lastUpdateTs=now();
 let timer=null;
 let closed=false;

 const emit=()=>{for(const fn of listeners)try{fn(getSnapshot());}catch{}};

 function recordHistory(alias,gpus,tsSec){
  for(const gpu of gpus){
   const key=`${alias}:${gpu.index}`;
   let arr=history.get(key);
   if(!arr){arr=[];history.set(key,arr);}
   arr.push({ts:tsSec,mem_pct:gpu.mem_pct,util_gpu:gpu.util_gpu,temp_c:gpu.temp_c});
   if(arr.length>HISTORY_MAXLEN)arr.splice(0,arr.length-HISTORY_MAXLEN);
  }
 }

 function buildNodeEntry(res,tsMs){
  const gpus=res.gpus.map(g=>({
   ...g,
   history:(history.get(`${res.alias}:${g.index}`)||[]).slice()
  }));
  const usedVram=gpus.reduce((sum,g)=>sum+g.mem_used_mb,0);
  const totalVram=gpus.reduce((sum,g)=>sum+g.mem_total_mb,0);
  return{
   alias:res.alias,
   hostname:res.hostname||res.alias,
   status:'online',
   latency_ms:res.latency_ms||0,
   last_seen:formatHms(tsMs),
   error:null,
   used_vram_mb:usedVram,
   total_vram_mb:totalVram,
   gpu_count:gpus.length,
   gpus
  };
 }

 function getSnapshot(){
  const nodeList=[...nodes.values()].map(node=>({
   ...node,
   gpus:node.gpus.map(g=>({
    ...g,
    history:(history.get(`${node.alias}:${g.index}`)||g.history||[]).slice()
   }))
  }));
  let totalGpus=0,onlineNodes=0,usedVramMb=0,totalVramMb=0,readyGpus=0,free24Gpus=0,utilSum=0,maxTemp=0;
  for(const node of nodeList){
   if(node.status==='online')onlineNodes++;
   for(const g of node.gpus){
    totalGpus++;
    usedVramMb+=g.mem_used_mb;
    totalVramMb+=g.mem_total_mb;
    utilSum+=g.util_gpu;
    if(g.temp_c>maxTemp)maxTemp=g.temp_c;
    if(g.mem_free_mb>=16384&&g.util_gpu<20)readyGpus++;
    if(g.mem_free_mb>=24576)free24Gpus++;
   }
  }
  return{
   updated_at:formatHms(lastUpdateTs),
   updated_ts:lastUpdateTs,
   scanning,
   polling,
   paused,
   interval_sec:intervalSec,
   total_ssh_hosts:totalSshHosts,
   summary:{
    online_nodes:onlineNodes,
    total_nodes:nodeList.length,
    total_gpus:totalGpus,
    used_vram_mb:usedVramMb,
    total_vram_mb:totalVramMb,
    vram_pct:totalVramMb>0?Math.round((usedVramMb/totalVramMb)*1000)/10:0,
    ready_gpus:readyGpus,
    free_24g_gpus:free24Gpus,
    avg_util:totalGpus>0?Math.round(utilSum/totalGpus):0,
    max_temp_c:maxTemp
   },
   nodes:nodeList,
   other_hosts:otherHosts.slice()
  };
 }

 async function rescan(){
  if(scanning||closed)return getSnapshot();
  scanning=true;
  lastUpdateTs=now();
  emit();
  try{
   const aliases=listAliases();
   totalSshHosts=aliases.length;
   const results=await mapLimit(aliases,PROBE_MAX_WORKERS,alias=>probeHost(alias));
   if(closed)return getSnapshot();
   const tsMs=now(),tsSec=Math.floor(tsMs/1000);
   const online=[],others=[];
   for(const res of results){
    if(res.kind==='online')online.push(res);
    else others.push({alias:res.alias,hostname:res.hostname||'',status:res.kind,reason:res.reason||''});
   }
   const byHost=new Map();
   for(const res of online){
    const key=(res.hostname||res.alias).trim().toLowerCase();
    if(!byHost.has(key))byHost.set(key,[]);
    byHost.get(key).push(res);
   }
   nodes.clear();
   for(const group of byHost.values()){
    group.sort((a,b)=>comparePriority(a.alias,b.alias));
    const primary=group[0];
    recordHistory(primary.alias,primary.gpus,tsSec);
    nodes.set(primary.alias,buildNodeEntry(primary,tsMs));
    for(const dup of group.slice(1)){
     others.push({
      alias:dup.alias,
      hostname:dup.hostname||primary.hostname||primary.alias,
      status:'duplicate',
      reason:`与 ${primary.alias} 同一主机 (${primary.hostname||primary.alias})`
     });
    }
   }
   const order={duplicate:0,no_gpu:1,offline:2};
   others.sort((a,b)=>(order[a.status]??9)-(order[b.status]??9)||a.alias.localeCompare(b.alias));
   otherHosts=others;
   lastUpdateTs=tsMs;
  }finally{
   scanning=false;
   emit();
  }
  return getSnapshot();
 }

 async function pollActive(){
  if(polling||scanning||closed)return getSnapshot();
  const aliases=[...nodes.keys()];
  if(!aliases.length)return rescan();
  polling=true;
  emit();
  try{
   const results=await mapLimit(aliases,POLL_MAX_WORKERS,alias=>probeHost(alias));
   if(closed)return getSnapshot();
   const tsMs=now(),tsSec=Math.floor(tsMs/1000);
   for(const res of results){
    const prev=nodes.get(res.alias);
    if(!prev)continue;
    if(res.kind==='online'){
     recordHistory(res.alias,res.gpus,tsSec);
     nodes.set(res.alias,buildNodeEntry(res,tsMs));
    }else{
     nodes.set(res.alias,{
      ...prev,
      status:'offline',
      error:res.reason||'连接中断',
      latency_ms:res.latency_ms||0
     });
    }
   }
   lastUpdateTs=tsMs;
  }finally{
   polling=false;
   emit();
  }
  return getSnapshot();
 }

 function scheduleTimer(){
  if(timer){clearInterval(timer);timer=null;}
  if(closed||paused)return;
  timer=setInterval(()=>{
   if(!paused&&!scanning&&!polling&&listeners.size>0)void pollActive();
  },intervalSec*1000);
 }

 function setConfig({interval,isPaused}={}){
  if(interval!==undefined&&ALLOWED_INTERVALS.includes(Number(interval)))intervalSec=Number(interval);
  if(isPaused!==undefined)paused=Boolean(isPaused);
  scheduleTimer();
  emit();
 }

 function start(){
  if(closed)return;
  scheduleTimer();
  if(!nodes.size&&!scanning)void rescan();
 }

 function stop(){
  if(timer){clearInterval(timer);timer=null;}
 }

 function dispose(){
  closed=true;
  stop();
  listeners.clear();
 }

 return{
  getSnapshot,
  rescan,
  pollActive,
  setConfig,
  start,
  stop,
  dispose,
  subscribe(fn){
   listeners.add(fn);
   return()=>{listeners.delete(fn);};
  }
 };
}

module.exports={
 ALLOWED_INTERVALS,
 DEFAULT_INTERVAL_SEC,
 HISTORY_MAXLEN,
 REMOTE_CMD,
 shortenGpuName,
 cleanErrorReason,
 parseSshConfigText,
 parseSshConfig,
 parseRemoteOutput,
 createGpuMonitor
};
