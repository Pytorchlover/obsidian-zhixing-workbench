'use strict';

const PROJECT_LABELS={
 'Ego项目':['Ego 数据采集','多相机 · 同步与质量控制'],
 'OpenPI-Training-Deployment':['OpenPI 训练与部署','策略训练 · 真机验证'],
 'WujiArm-VR-Teleoperation':['WujiArm VR 遥操作','Quest 3 · 双臂控制'],
 'OpenArm-ROS2-Control':['OpenArm / ROS2 控制','机器人工程 · 控制'],
 'OpenArm-VLA-Data-Collection':['OpenArm VLA 数据采集','采集系统 · 数据组织'],
 'AI-Knowledge-Base':['AI + Obsidian 知识库','知识积累 · 工作流']
};

const WIKI_LABELS={
 'VLA':'VLA',
 'World-Models':'世界模型',
 'Data-Collection':'数据采集',
 'Robotics':'机器人工程',
 'Agents':'Agent',
 'Landscape':'产业图谱',
 'Embodied-Platform':'具身平台',
 'Tools':'工具',
 'reviews':'复盘',
 'daily':'日志',
 'general':'知识'
};

const EXCLUDED_PROJECT_DIRS=new Set(['个人工作台']);

function projectDirOf(path){
 const s=String(path||'');
 if(!s.startsWith('projects/'))return null;
 const parts=s.split('/');
 if(parts.length<3)return null;
 const dir=parts[1];
 if(!dir||dir.startsWith('.')||EXCLUDED_PROJECT_DIRS.has(dir))return null;
 if(s.includes('/plugin/')||s.includes('/设计预览/')||s.includes('/assets/'))return null;
 return dir;
}

function isProjectNotePath(path){
 const s=String(path||'');
 return Boolean(projectDirOf(s))&&s.endsWith('.md');
}

function projectTitleOf(dir){
 return PROJECT_LABELS[dir]?.[0]||dir;
}

function relativeFolderOf(path,dir){
 const prefix=`projects/${dir}/`;
 const rest=String(path||'').startsWith(prefix)?String(path).slice(prefix.length):'';
 const idx=rest.lastIndexOf('/');
 return idx>0?rest.slice(0,idx):'';
}

function sortDocsDesc(a,b){
 if(b.mtime!==a.mtime)return b.mtime-a.mtime;
 if(a.isContext!==b.isContext)return a.isContext?1:-1;
 return a.basename.localeCompare(b.basename,'zh-CN');
}

function discoverProjects(files,{pinned=[]}={}){
 const pinList=Array.isArray(pinned)?pinned:[];
 const pinIndex=new Map(pinList.map((dir,i)=>[dir,i]));
 const groups=new Map();

 for(const file of files||[]){
  if(!file?.path||!isProjectNotePath(file.path))continue;
  const dir=projectDirOf(file.path);
  const basename=file.basename||file.path.slice(file.path.lastIndexOf('/')+1).replace(/\.md$/i,'');
  const isContext=basename==='_context';
  const mtime=Number(file.stat?.mtime||0);
  const folder=relativeFolderOf(file.path,dir);
  const doc={
   file,
   path:file.path,
   basename,
   isContext,
   title:isContext?'项目上下文 (_context)':basename,
   folder,
   mtime
  };
  let group=groups.get(dir);
  if(!group){
   group={dir,docs:[]};
   groups.set(dir,group);
  }
  group.docs.push(doc);
 }

 const projects=[];
 for(const {dir,docs} of groups.values()){
  docs.sort(sortDocsDesc);
  const contextDoc=docs.find(d=>d.isContext)||null;
  const regularDocs=docs.filter(d=>!d.isContext);
  const lastUpdated=docs.reduce((max,d)=>Math.max(max,d.mtime),0);
  // Prefer the newest regular doc for preview when updated in the same session as _context.md.
  let latestDoc=regularDocs[0]||contextDoc||null;
  if(contextDoc&&regularDocs[0]&&contextDoc.mtime>regularDocs[0].mtime+60000){
   latestDoc=contextDoc;
  }
  const folderSet=new Set();
  let hasRootDocs=false;
  for(const d of regularDocs){
   if(d.folder)folderSet.add(d.folder);
   else hasRootDocs=true;
  }
  const folders=[...folderSet].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  const title=projectTitleOf(dir);
  const defaultSubtitle=PROJECT_LABELS[dir]?.[1]||'';
  projects.push({
   dir,
   title,
   subtitle:defaultSubtitle||(latestDoc?`最近：${latestDoc.basename==='_context'?'项目上下文':latestDoc.basename}`:'项目目录'),
   defaultSubtitle,
   path:contextDoc?.path||latestDoc?.path||`projects/${dir}`,
   contextPath:contextDoc?.path||null,
   contextDoc,
   docs,
   regularDocs,
   docCount:docs.length,
   regularCount:regularDocs.length,
   latestDoc,
   lastUpdated,
   folders,
   hasRootDocs,
   pinned:pinIndex.has(dir),
   pinOrder:pinIndex.has(dir)?pinIndex.get(dir):Infinity
  });
 }

 projects.sort((a,b)=>{
  if(a.pinned!==b.pinned)return a.pinned?-1:1;
  if(a.pinned&&a.pinOrder!==b.pinOrder)return a.pinOrder-b.pinOrder;
  if(b.lastUpdated!==a.lastUpdated)return b.lastUpdated-a.lastUpdated;
  return a.title.localeCompare(b.title,'zh-CN');
 });

 return projects;
}

function searchProjects(projects,query){
 const q=String(query||'').trim().toLocaleLowerCase();
 if(!q)return (projects||[]).map(project=>({project,matchedDocs:[],projectHit:false}));
 const results=[];
 for(const project of projects||[]){
  const projectHit=(project.title+' '+project.dir+' '+(project.defaultSubtitle||'')+' '+project.subtitle).toLocaleLowerCase().includes(q);
  const matchedDocs=project.docs.filter(d=>(d.title+' '+d.basename+' '+d.folder).toLocaleLowerCase().includes(q));
  if(projectHit||matchedDocs.length){
   results.push({project,matchedDocs,projectHit});
  }
 }
 return results;
}

function collectRecentNotes(files,{getFrontmatter=()=>null,scope='all',limit=6}={}){
 const items=[];
 for(const file of files||[]){
  if(!file?.path||!file.path.endsWith('.md'))continue;
  const basename=file.basename||file.path.slice(file.path.lastIndexOf('/')+1).replace(/\.md$/i,'');
  const mtime=Number(file.stat?.mtime||0);

  if(isProjectNotePath(file.path)){
   if(scope==='wiki')continue;
   const dir=projectDirOf(file.path);
   const projectTitle=projectTitleOf(dir);
   const isContext=basename==='_context';
   const folder=relativeFolderOf(file.path,dir);
   items.push({
    file,
    path:file.path,
    basename,
    title:isContext?`${projectTitle} · 项目上下文`:basename,
    source:'project',
    projectDir:dir,
    badge:projectTitle,
    folder,
    isContext,
    mtime
   });
   continue;
  }

  if(file.path.startsWith('wiki/')){
   if(scope==='project')continue;
   if(['index','log','个人工作台使用指南'].includes(basename))continue;
   if(basename.endsWith('MOC')||/^\d{4}-\d{2}-\d{2}$/.test(basename))continue;
   const fmType=getFrontmatter(file)?.type;
   if(['daily','moc','index','log'].includes(fmType))continue;
   const parts=file.path.split('/');
   const cat=parts.length>2?parts[1]:'general';
   items.push({
    file,
    path:file.path,
    basename,
    title:basename,
    source:'wiki',
    projectDir:null,
    badge:WIKI_LABELS[cat]||cat,
    folder:parts.length>2?parts[1]:'',
    isContext:false,
    mtime
   });
  }
 }

 items.sort((a,b)=>{
  if(b.mtime!==a.mtime)return b.mtime-a.mtime;
  if(a.isContext!==b.isContext)return a.isContext?1:-1;
  return a.title.localeCompare(b.title,'zh-CN');
 });

 return items.slice(0,Math.max(1,Number(limit)||6));
}

function formatRelativeTime(mtime,now=Date.now()){
 const ts=Number(mtime||0);
 if(!ts)return '';
 const d=new Date(ts),ref=new Date(now);
 const pad=n=>String(n).padStart(2,'0');
 const hm=`${pad(d.getHours())}:${pad(d.getMinutes())}`;
 const dayKey=x=>`${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
 if(dayKey(d)===dayKey(ref))return `今天 ${hm}`;
 const yesterday=new Date(ref.getFullYear(),ref.getMonth(),ref.getDate()-1);
 if(dayKey(d)===dayKey(yesterday))return `昨天 ${hm}`;
 if(d.getFullYear()===ref.getFullYear())return `${pad(d.getMonth()+1)}/${pad(d.getDate())}`;
 return `${d.getFullYear()}/${pad(d.getMonth()+1)}/${pad(d.getDate())}`;
}

function sanitizeNoteName(raw){
 const clean=String(raw||'').trim().replace(/\.md$/i,'').trim();
 if(!clean)throw new Error('请输入笔记名称。');
 if(clean.length>120)throw new Error('笔记名称请控制在 120 字以内。');
 if(/[\\/:*?"<>|]/.test(clean)||clean.startsWith('.')||clean.includes('..')){
  throw new Error('笔记名称不能包含斜杠、特殊符号或以点开头。');
 }
 return clean;
}

function sanitizeSubfolder(raw){
 const clean=String(raw||'').trim().replace(/^\/+|\/+$/g,'');
 if(!clean)return '';
 const parts=clean.split('/').map(s=>s.trim()).filter(Boolean);
 for(const p of parts){
  if(p==='.'||p==='..'||p.startsWith('.')||/[\\:*?"<>|]/.test(p)){
   throw new Error('子目录名称包含无效字符。');
  }
 }
 return parts.join('/');
}

function resolveVaultFileHref(href,vaultBasePath){
 const raw=String(href||'').trim();
 if(!raw||!vaultBasePath)return null;
 const normBase=String(vaultBasePath).replace(/\\/g,'/').replace(/\/+$/,'');
 if(!normBase)return null;
 let pathPart=raw,line=undefined;
 const hashIdx=raw.indexOf('#');
 if(hashIdx>=0){
  pathPart=raw.slice(0,hashIdx);
  const frag=raw.slice(hashIdx+1);
  const m=frag.match(/^L(\d+)(?:-L?\d+)?$/i);
  if(m)line=Math.max(0,Number(m[1])-1);
 }
 if(/^file:\/\//i.test(pathPart)){
  let decoded='';
  try{decoded=decodeURIComponent(pathPart.replace(/^file:\/\//i,''));}catch{return null;}
  if(/^\/[A-Za-z]:\//.test(decoded))decoded=decoded.slice(1);
  decoded=decoded.replace(/\\/g,'/');
  if(decoded===normBase||!decoded.startsWith(normBase+'/'))return null;
  const rel=decoded.slice(normBase.length+1);
  return rel?{path:rel,line}:null;
 }
 return null;
}

module.exports={
 PROJECT_LABELS,
 WIKI_LABELS,
 projectDirOf,
 isProjectNotePath,
 projectTitleOf,
 relativeFolderOf,
 discoverProjects,
 searchProjects,
 collectRecentNotes,
 formatRelativeTime,
 sanitizeNoteName,
 sanitizeSubfolder,
 resolveVaultFileHref
};
