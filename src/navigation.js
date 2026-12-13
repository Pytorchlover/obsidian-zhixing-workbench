'use strict';
const {renderNav}=require('./sidebar-nav');
const {fastRead}=require('./fast-read');
const {
 projectDirOf,
 projectTitleOf,
 searchProjects,
 formatRelativeTime,
 sanitizeNoteName,
 sanitizeSubfolder,
 resolveVaultFileHref
}=require('./projects-core');
const {ItemView,Modal,Notice,setIcon}=require('obsidian');
const {bjToday,bjShiftDay}=require('./beijing-time');

const TYPE='zhixing-navigation';
const LABELS={
 'VLA':'VLA 与具身模型',
 'World-Models':'世界模型',
 'Data-Collection':'数据采集',
 'Robotics':'机器人工程',
 'Agents':'Agent 学习',
 'Landscape':'产业与求职图谱',
 'Embodied-Platform':'具身平台架构',
 'Tools':'工具与方法',
 'reviews':'周期复盘',
 'daily':'整理日志',
 'general':'总览与路线',
 'source':'原始资料'
};

const el=(p,t,c,text)=>p.createEl(t,{cls:c,text});
function btn(p,text,cls,fn,ico){
 const b=el(p,'button','zd-btn '+(cls||''));
 b.type='button';
 if(ico){const s=el(b,'span','zd-icon');setIcon(s,ico);}
 if(text)el(b,'span','',text);
 if(fn){
  b.onclick=async event=>{
   try{await fn(event);}catch(e){new Notice('未完成：'+e.message);}
  };
 }
 return b;
}
function describe(s){
 return String(s||'').replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g,'$2').replace(/\[\[([^\]]+)\]\]/g,'$1').replace(/[*`]/g,'').trim();
}
function renderHighlighted(parent,segments){
 for(const seg of segments||[]){
  if(!seg?.text)continue;
  if(seg.hit)el(parent,'mark','zd-search-hit',seg.text);
  else parent.appendText(seg.text);
 }
}
function renderTagPills(parent,tags){
 if(!tags||!tags.length)return;
 const wrap=el(parent,'span','zd-search-tags');
 for(const t of tags.slice(0,4)){
  el(wrap,'span','zd-search-tag is-hit','#'+t);
 }
}

class NewProjectNoteModal extends Modal{
 constructor(app,plugin,project,onCreated=()=>{}){
  super(app);
  this.plugin=plugin;
  this.project=project;
  this.onCreated=onCreated;
 }
 onOpen(){
  this.modalEl.addClass('zd-daily-modal');
  el(this.contentEl,'h2','',`在「${this.project.title}」新建笔记`);
  el(this.contentEl,'p','zd-muted',`将创建在 projects/${this.project.dir}/ 下，并自动补全标准 frontmatter。`);
  const form=el(this.contentEl,'form','zd-recommend-form');
  const titleLab=el(form,'label','zd-recommend-field','笔记标题 *');
  const titleInput=el(titleLab,'input');
  titleInput.placeholder='如：2026-12-08_方案评审 或 问题排查记录';
  titleInput.required=true;

  const folderLab=el(form,'label','zd-recommend-field','子目录（留空则放在项目根目录）');
  const folderInput=el(folderLab,'input');
  folderInput.placeholder=this.project.folders.length?`如：${this.project.folders.join('、')}`:'如：会议纪要、调研（可选）';
  if(this.project.folders.length){
   const chips=el(form,'div','zd-filters');
   btn(chips,'项目根目录','',()=>{folderInput.value='';});
   for(const f of this.project.folders){
    btn(chips,f,'',()=>{folderInput.value=f;});
   }
  }

  const err=el(form,'p','zd-error');
  const foot=el(form,'div','zd-knowledge-actions');
  const submit=el(foot,'button','zd-btn zd-primary','创建并打开');
  submit.type='submit';
  btn(foot,'取消','zd-secondary',()=>this.close());

  form.onsubmit=async e=>{
   e.preventDefault();
   submit.disabled=true;
   err.textContent='';
   try{
    const name=sanitizeNoteName(titleInput.value);
    const sub=sanitizeSubfolder(folderInput.value);
    const folderPath=sub?`projects/${this.project.dir}/${sub}`:`projects/${this.project.dir}`;
    const fullPath=`${folderPath}/${name}.md`;
    if(this.app.vault.getAbstractFileByPath(fullPath)){
     throw new Error('同名笔记已存在，请换一个标题。');
    }
    await this.plugin.ensureFolders(folderPath);
    const day=bjToday();
    const content=`---\nstatus: active\ntype: project-note\ntags: [project]\ncreated: ${day}\nupdated: ${day}\nsources: []\n---\n\n# ${name}\n\n`;
    const file=await this.app.vault.create(fullPath,content);
    this.close();
    this.onCreated(file);
    await this.plugin.openNote(file.path);
    const activeLeaf=this.app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===file.path);
    if(activeLeaf){
     await activeLeaf.setViewState({type:'markdown',state:{...activeLeaf.view.getState(),mode:'source'}});
    }
   }catch(ex){
    err.textContent=ex.message;
   }finally{
    submit.disabled=false;
   }
  };
  queueMicrotask(()=>titleInput.focus());
 }
 onClose(){this.contentEl.empty();}
}

module.exports=function installNavigation(plugin){
 const app=plugin.app;
 const resolve=path=>app.vault.getAbstractFileByPath(path)||app.metadataCache.getFirstLinkpathDest(path,'知识库首页.md');

 plugin.isDirectory=path=>{
  const f=resolve(path);
  return f&&(f.path==='wiki/index.md'||f.basename==='项目总览'||f.path.startsWith('wiki/')&&f.basename.endsWith('MOC'));
 };

 async function navigateDirectory(state){
  if(plugin.navigate){
   return plugin.navigate(TYPE,async leaf=>{await leaf.view.setState(state);});
  }
  if(plugin.openingDesk)await plugin.openingDesk;
  if(plugin.openingDirectory)await plugin.openingDirectory;
  const operation=(async()=>{
   let leaf=plugin.getWorkbenchLeaf?plugin.getWorkbenchLeaf(TYPE):(app.workspace.getLeavesOfType(TYPE)[0]||app.workspace.getLeaf('tab'));
   if(leaf.view?.getViewType?.()!==TYPE)await leaf.setViewState({type:TYPE,active:true});
   await app.workspace.revealLeaf(leaf);
   if(leaf.isDeferred)await leaf.loadIfDeferred();
   await leaf.view.setState(state);
   await app.workspace.revealLeaf(leaf);
   app.workspace.setActiveLeaf(leaf,{focus:true});
   return leaf;
  })();
  plugin.openingDirectory=operation;
  try{return await operation;}finally{if(plugin.openingDirectory===operation)plugin.openingDirectory=null;}
 }

 plugin.openDirectory=async path=>{
  const target=resolve(path)?.path||(String(path||'').includes('项目总览')?'projects/项目总览.md':'wiki/index.md');
  const mode=target.includes('项目总览')?'projects':'knowledge';
  return navigateDirectory({mode,path:target,project:''});
 };

 plugin.openProject=async dirOrPath=>{
  const raw=String(dirOrPath||'').trim();
  const dir=projectDirOf(raw)||(raw.startsWith('projects/')?raw.split('/')[1]:raw);
  if(!dir)return plugin.openDirectory('项目总览');
  return navigateDirectory({mode:'project',project:dir,path:`projects/${dir}`});
 };

 plugin.refreshDirectories=({preserveTyping=false}={})=>{
  for(const leaf of app.workspace.getLeavesOfType(TYPE)){
   if(!leaf.view||typeof leaf.view.render!=='function')continue;
   if(preserveTyping&&leaf.view.contentEl?.contains(document.activeElement)&&document.activeElement?.tagName==='INPUT')continue;
   void leaf.view.render();
  }
 };

 class DirectoryView extends ItemView{
  constructor(leaf){
   super(leaf);
   this.mode='knowledge';
   this.path='wiki/index.md';
   this.projectDir='';
   this.query='';
   this.category='all';
   this.folder='all';
   this.sort='recent';
   this.serial=0;
  }
  getViewType(){return TYPE;}
  getDisplayText(){
   if(this.mode==='project'&&this.projectDir)return projectTitleOf(this.projectDir);
   if(this.mode==='projects'||this.path.includes('项目总览'))return '项目空间';
   return this.path==='wiki/index.md'?'知识索引':resolve(this.path)?.basename.replace(' MOC','')||'知识索引';
  }
  getIcon(){
   if(this.mode==='project'||this.mode==='projects'||this.path.includes('项目总览'))return 'folder-open';
   return 'library';
  }
  getState(){return{mode:this.mode,path:this.path,project:this.projectDir};}
  async setState(state){
   this.pendingInit=false;
   const nextProject=state?.project||'';
   const nextPath=state?.path||this.path||'wiki/index.md';
   const nextMode=state?.mode||(nextProject?'project':nextPath.includes('项目总览')?'projects':'knowledge');
   const unchanged=this.root&&this.mode===nextMode&&this.path===nextPath&&this.projectDir===nextProject&&!state?.mode&&!state?.path&&!state?.project;
   if(unchanged)return;
   this.mode=nextMode;
   this.path=nextPath;
   this.projectDir=nextProject;
   this.query='';
   this.category='all';
   this.folder='all';
   this.sort='recent';
   void this.render();
  }
  async onOpen(){
   this.contentEl.addClass('zd-view');
   this.pendingInit=true;
   queueMicrotask(()=>{if(this.pendingInit){this.pendingInit=false;void this.render();}});
  }
  async onClose(){
   this.pendingInit=false;
   this.serial++;
   this.contentEl.removeClass('zd-view');
  }
  buildShell(activeNav,activeTopic=''){
   this.contentEl.empty();
   this.root=el(this.contentEl,'div','zd zd-library');
   const side=el(this.root,'aside','zd-side');
   const brand=el(side,'div','zd-brand');
   const sprout=el(brand,'span','zd-icon');setIcon(sprout,'sprout');
   el(brand,'span','','知行之间');
   const nav=el(side,'nav','zd-nav');nav.setAttribute('aria-label','个人空间导航');
   renderNav(nav,plugin,btn,{active:activeNav});
   el(side,'p','zd-side-label','研究领域');
   for(const [title,path] of [['VLA 与具身模型','VLA MOC'],['世界模型','世界模型 MOC'],['数据采集','数据采集 MOC'],['机器人工程','机器人工程 MOC'],['Agent 与工具','Agent 学习 MOC']]){
    btn(side,title,'zd-topic'+(activeTopic===path?' is-active':''),()=>plugin.openDirectory(path),'circle-small');
   }
   require('./theme').slot(side);
   return el(this.root,'main','zd-main');
  }

  renderProjectsOverview(request){
   const main=this.buildShell('projects');
   const top=el(main,'div','zd-top');
   const crumb=el(top,'nav','zd-crumb');
   btn(crumb,'工作台','zd-link',()=>plugin.openDesk(),'house');
   el(crumb,'span','','/');
   el(crumb,'span','','项目空间');
   const overviewNote=resolve('projects/项目总览.md');
   if(overviewNote)btn(top,'项目总览原笔记','zd-search',()=>plugin.openNote(overviewNote.path,undefined,true),'file-text');

   const header=el(main,'header','zd-heading');
   const intro=el(header,'div');
   el(intro,'h1','','项目空间');
   el(intro,'p','zd-date','按最近活跃度自动排序，支持置顶常用项目，并可直接搜索项目内的任意笔记。');

   const body=el(main,'div','zd-directory-body');
   const allProjects=plugin.projectFiles();
   this.items=allProjects;

   const tools=el(body,'div','zd-directory-tools');
   const label=el(tools,'label','zd-library-search');
   const ico=el(label,'span','zd-icon');setIcon(ico,'search');
   const search=el(label,'input');
   search.type='search';
   search.placeholder='搜索项目名称、文档正文或 #标签（如：例会、groot、PRD）…';
   search.setAttribute('aria-label','搜索项目与项目文档');
   search.value=this.query;

   const sort=el(tools,'select','zd-sort');
   sort.setAttribute('aria-label','排序方式');
   for(const [value,text] of [['recent','最近活跃'],['docs','文档数量'],['title','名称排序']]){
    const o=el(sort,'option','',text);o.value=value;
   }
   sort.value=this.sort||'recent';
   sort.onchange=()=>{this.sort=sort.value;draw();};

   const count=el(body,'p','zd-directory-count');count.setAttribute('role','status');
   const grid=el(body,'div','zd-project-grid');

   let ftByProject=new Map();
   let ftQuery='';
   let ftSeq=0;
   let ftTimer=null;

   const draw=()=>{
    const q=this.query.trim();
    const baseMatches=searchProjects(allProjects,q);
    const byDir=new Map(baseMatches.map(m=>[m.project.dir,{project:m.project,matchedDocs:[...m.matchedDocs],ftScore:0}]));
    if(q&&ftQuery===q&&ftByProject.size){
     for(const [dir,hits] of ftByProject){
      const proj=allProjects.find(p=>p.dir===dir);
      if(!proj)continue;
      let entry=byDir.get(dir);
      if(!entry){entry={project:proj,matchedDocs:[],ftScore:0};byDir.set(dir,entry);}
      entry.ftScore=Math.max(entry.ftScore,hits[0]?.score||0);
      const docMap=new Map(proj.docs.map(d=>[d.path,d]));
      const existing=new Map(entry.matchedDocs.map(d=>[d.path,d]));
      for(const hit of hits){
       const baseDoc=docMap.get(hit.path);
       if(!baseDoc)continue;
       const enriched={...baseDoc,hit};
       if(existing.has(hit.path)){
        const idx=entry.matchedDocs.findIndex(d=>d.path===hit.path);
        if(idx>=0)entry.matchedDocs[idx]=enriched;
       }else{
        entry.matchedDocs.push(enriched);
        existing.set(hit.path,enriched);
       }
      }
      entry.matchedDocs.sort((a,b)=>((b.hit?.score||0)-(a.hit?.score||0))||((b.mtime||0)-(a.mtime||0)));
     }
    }
    const matches=[...byDir.values()];
    matches.sort((a,b)=>{
     if(q&&(b.ftScore!==a.ftScore))return b.ftScore-a.ftScore;
     if(a.project.pinned!==b.project.pinned)return a.project.pinned?-1:1;
     if(a.project.pinned&&a.project.pinOrder!==b.project.pinOrder)return a.project.pinOrder-b.project.pinOrder;
     if(this.sort==='title')return a.project.title.localeCompare(b.project.title,'zh-CN');
     if(this.sort==='docs')return (b.project.docCount-a.project.docCount)||(b.project.lastUpdated-a.project.lastUpdated);
     return (b.project.lastUpdated-a.project.lastUpdated)||a.project.title.localeCompare(b.project.title,'zh-CN');
    });
    const matchedDocTotal=matches.reduce((sum,m)=>sum+m.matchedDocs.length,0);
    count.textContent=q
     ?`匹配 ${matches.length} 个项目${matchedDocTotal?` · 命中 ${matchedDocTotal} 篇项目文档`:''}`
     :`共 ${matches.length} 个项目 · ${allProjects.reduce((s,p)=>s+p.docCount,0)} 篇项目文档`;
    grid.empty();

    if(!matches.length){
     const empty=el(grid,'div','zd-empty');
     el(empty,'strong','','没有找到匹配的项目或文档');
     el(empty,'p','','换个关键词试试，或清除搜索条件查看全部项目。');
     btn(empty,'清除搜索','zd-secondary',()=>{this.query='';ftByProject=new Map();ftQuery='';search.value='';draw();});
     return;
    }

    for(const {project,matchedDocs} of matches){
     const card=el(grid,'div','zd-project-card');
     card.setAttribute('role','button');
     card.tabIndex=0;
     card.dataset.projectDir=project.dir;
     const openHub=()=>plugin.openProject(project.dir);
     card.onclick=openHub;
     card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openHub();}};

     const head=el(card,'div','zd-project-card-head');
     const titleWrap=el(head,'div','zd-project-card-title');
     el(titleWrap,'strong','',project.title);
     if(project.defaultSubtitle)el(titleWrap,'span','zd-card-description',project.defaultSubtitle);

     const pinBtn=btn(head,'','zd-pin-btn'+(project.pinned?' is-pinned':''),async e=>{
      e.stopPropagation();
      const pinned=await plugin.togglePinProject(project.dir);
      new Notice(pinned?`已置顶「${project.title}」`:`已取消置顶「${project.title}」`);
     },'pin');
     pinBtn.setAttribute('aria-label',project.pinned?`取消置顶 ${project.title}`:`置顶 ${project.title}`);
     pinBtn.title=project.pinned?'取消置顶':'置顶到首页';

     const previewDocs=matchedDocs.length
      ?matchedDocs.slice(0,4)
      :(project.regularDocs.length?project.regularDocs.slice(0,2):project.docs.slice(0,1));

     if(previewDocs.length){
      const docWrap=el(card,'div','zd-project-doc-links');
      if(matchedDocs.length)el(docWrap,'span','zd-card-kicker',`命中 ${matchedDocs.length} 篇文档`);
      for(const doc of previewDocs){
       const docBtn=btn(docWrap,'','zd-project-doc-link',e=>{
        e.stopPropagation();
        return plugin.openNote(doc.path);
       },'file-text');
       const labelText=doc.folder?`${doc.folder} / ${doc.basename}`:(doc.isContext?'项目上下文 (_context)':doc.basename);
       const docCopy=el(docBtn,'span','zd-project-doc-copy');
       const docHead=el(docCopy,'span','zd-project-doc-head');
       el(docHead,'span','zd-project-doc-name',labelText);
       if(doc.hit?.matchedTags?.length)renderTagPills(docHead,doc.hit.matchedTags.slice(0,2));
       if(doc.hit?.snippet?.length){
        const snip=el(docCopy,'span','zd-search-snippet is-compact');
        renderHighlighted(snip,doc.hit.snippet);
       }
       if(doc.mtime)el(docBtn,'span','zd-project-doc-time',formatRelativeTime(doc.mtime));
      }
     }

     const meta=el(card,'div','zd-card-meta');
     el(meta,'span','',`${project.docCount} 篇文档${project.lastUpdated?' · '+formatRelativeTime(project.lastUpdated):''}`);
     const arrow=el(meta,'span','zd-icon');setIcon(arrow,'arrow-up-right');
    }
   };

   const runFullText=()=>{
    window.clearTimeout(ftTimer);
    const q=this.query.trim();
    if(!q||!plugin.vaultSearch){
     ftByProject=new Map();ftQuery='';draw();return;
    }
    const seq=++ftSeq;
    ftTimer=window.setTimeout(async()=>{
     try{
      const hits=await plugin.vaultSearch.search(q,{scope:'project',limit:120});
      if(request!==this.serial||seq!==ftSeq||this.query.trim()!==q)return;
      const grouped=new Map();
      for(const h of hits){
       const dir=projectDirOf(h.path);
       if(!dir)continue;
       if(!grouped.has(dir))grouped.set(dir,[]);
       grouped.get(dir).push(h);
      }
      ftByProject=grouped;
      ftQuery=q;
      draw();
     }catch{}
    },70);
   };

   search.oninput=()=>{this.query=search.value;draw();runFullText();};
   draw();
   if(this.query.trim())runFullText();
   if(request===this.serial){this.contentEl.scrollTop=0;this.leaf.updateHeader();}
  }

  async renderProjectHub(request){
   const allProjects=plugin.projectFiles();
   const project=allProjects.find(p=>p.dir===this.projectDir);
   const main=this.buildShell('projects');
   const top=el(main,'div','zd-top');
   const crumb=el(top,'nav','zd-crumb');
   btn(crumb,'工作台','zd-link',()=>plugin.openDesk(),'house');
   el(crumb,'span','','/');
   btn(crumb,'项目空间','zd-link',()=>plugin.openDirectory('项目总览'));
   el(crumb,'span','','/');
   el(crumb,'span','',project?project.title:projectTitleOf(this.projectDir));

   if(!project){
    const body=el(main,'div','zd-directory-body');
    const empty=el(body,'div','zd-empty');
    el(empty,'strong','','未找到该项目目录或项目下暂无文档');
    el(empty,'p','',`路径：projects/${this.projectDir}`);
    btn(empty,'返回项目空间','zd-secondary',()=>plugin.openDirectory('项目总览'),'arrow-left');
    this.leaf.updateHeader();
    return;
   }

   const topActions=el(top,'div','zd-project-hub-actions');
   btn(topActions,project.pinned?'已置顶':'置顶到首页','zd-link'+(project.pinned?' is-pinned':''),async()=>{
    const pinned=await plugin.togglePinProject(project.dir);
    new Notice(pinned?`已置顶「${project.title}」`:`已取消置顶「${project.title}」`);
   },'pin');
   btn(topActions,'新建笔记','zd-primary',()=>{
    new NewProjectNoteModal(app,plugin,project,()=>void this.render()).open();
   },'file-plus');

   const header=el(main,'header','zd-heading');
   const intro=el(header,'div');
   el(intro,'h1','',project.title);
   const descParts=[`${project.docCount} 篇项目文档`];
   if(project.folders.length)descParts.push(`${project.folders.length} 个子目录`);
   if(project.lastUpdated)descParts.push(`最近更新 ${formatRelativeTime(project.lastUpdated)}`);
   el(intro,'p','zd-date',descParts.join(' · '));

   const body=el(main,'div','zd-directory-body');

   if(project.contextDoc){
    const ctx=el(body,'div','zd-project-context-card');
    const ctxLeft=el(ctx,'div','zd-project-context-copy');
    const ctxIcon=el(ctxLeft,'span','zd-project-icon');setIcon(ctxIcon,'compass');
    const ctxText=el(ctxLeft,'div');
    el(ctxText,'strong','','项目上下文（_context.md）');
    el(ctxText,'p','zd-muted',`项目目标、当前阶段、架构索引与关键决策 · 更新于 ${formatRelativeTime(project.contextDoc.mtime)}`);
    btn(ctx,'打开上下文','zd-secondary',()=>plugin.openNote(project.contextPath),'arrow-up-right');
   }

   const tools=el(body,'div','zd-directory-tools');
   const label=el(tools,'label','zd-library-search');
   const ico=el(label,'span','zd-icon');setIcon(ico,'search');
   const search=el(label,'input');
   search.type='search';
   search.placeholder=`搜索「${project.title}」的标题、正文或 #标签…`;
   search.setAttribute('aria-label','搜索项目内文档');
   search.value=this.query;

   const sort=el(tools,'select','zd-sort');
   sort.setAttribute('aria-label','排序方式');
   for(const [value,text] of [['recent','最近更新'],['title','名称排序']]){
    const o=el(sort,'option','',text);o.value=value;
   }
   sort.value=this.sort||'recent';
   sort.onchange=()=>{this.sort=sort.value;draw();};

   const baseDocs=project.regularDocs.length?project.regularDocs:project.docs;
   const filterButtons=[];
   if(project.folders.length){
    const filters=el(body,'div','zd-filters');
    filters.setAttribute('aria-label','子目录筛选');
    const choices=[['all','全部',baseDocs.length]];
    if(project.hasRootDocs)choices.push(['__root__','项目根目录',baseDocs.filter(d=>!d.folder).length]);
    for(const f of project.folders){
     choices.push([f,f,baseDocs.filter(d=>d.folder===f).length]);
    }
    for(const [id,name,n] of choices){
     const b=btn(filters,`${name} · ${n}`,'',()=>{this.folder=id;draw();});
     filterButtons.push([id,b]);
    }
   }

   const count=el(body,'p','zd-directory-count');count.setAttribute('role','status');
   const list=el(body,'div','zd-library-list');

   let ftHits=new Map();
   let ftQuery='';
   let ftSeq=0;
   let ftTimer=null;

   const draw=()=>{
    const qRaw=this.query.trim();
    const q=qRaw.toLocaleLowerCase();
    const activeHits=qRaw&&ftQuery===qRaw?ftHits:new Map();
    const pool=q?project.docs:baseDocs;
    const matches=pool.filter(d=>{
     if(this.folder==='__root__'&&d.folder)return false;
     if(this.folder!=='all'&&this.folder!=='__root__'&&d.folder!==this.folder)return false;
     if(!q)return true;
     return activeHits.has(d.path)||(d.title+' '+d.basename+' '+d.folder).toLocaleLowerCase().includes(q);
    }).sort((a,b)=>{
     if(q&&this.sort!=='title'){
      const sa=activeHits.get(a.path)?.score||0;
      const sb=activeHits.get(b.path)?.score||0;
      if(sb!==sa)return sb-sa;
     }
     if(this.sort==='title')return a.basename.localeCompare(b.basename,'zh-CN');
     return (b.mtime-a.mtime)||a.basename.localeCompare(b.basename,'zh-CN');
    });

    for(const [id,b] of filterButtons){
     b.classList.toggle('is-active',id===this.folder);
     b.setAttribute('aria-pressed',String(id===this.folder));
    }
    count.textContent=qRaw?`命中 ${matches.length} 篇文档`:`${matches.length} 篇文档`;
    list.empty();

    if(!matches.length){
     const empty=el(list,'div','zd-empty');
     el(empty,'strong','','当前筛选下没有文档');
     el(empty,'p','','清除搜索或切换目录试试，也可以直接新建一篇项目笔记。');
     btn(empty,'清除筛选','zd-secondary',()=>{this.query='';this.folder='all';ftHits=new Map();ftQuery='';search.value='';draw();});
     return;
    }

    for(const doc of matches){
     const hit=activeHits.get(doc.path);
     const row=btn(list,'','zd-library-row',()=>plugin.openNote(doc.path));
     row.dataset.path=doc.path;
     const copy=el(row,'span','zd-library-copy');
     const kickerRow=el(copy,'span','zd-kicker-row');
     el(kickerRow,'span','zd-card-kicker',doc.isContext?'项目上下文':(doc.folder||'项目根目录'));
     if(hit?.matchedTags?.length)renderTagPills(kickerRow,hit.matchedTags);
     const titleEl=el(copy,'strong','');
     if(hit?.titleSegments?.length&&!doc.isContext)renderHighlighted(titleEl,hit.titleSegments);
     else titleEl.textContent=doc.isContext?'项目上下文 (_context)':doc.basename;
     if(hit?.snippet?.length){
      const snip=el(copy,'span','zd-search-snippet');
      renderHighlighted(snip,hit.snippet);
     }
     const meta=el(row,'span','zd-card-meta');
     el(meta,'span','',doc.mtime?'更新于 '+formatRelativeTime(doc.mtime):'');
     const arrow=el(meta,'span','zd-icon');setIcon(arrow,'arrow-up-right');
    }
   };

   const runFullText=()=>{
    window.clearTimeout(ftTimer);
    const q=this.query.trim();
    if(!q||!plugin.vaultSearch){ftHits=new Map();ftQuery='';draw();return;}
    const seq=++ftSeq;
    ftTimer=window.setTimeout(async()=>{
     try{
      const hits=await plugin.vaultSearch.search(q,{scope:'project',pathPrefix:`projects/${project.dir}/`,limit:150});
      if(request!==this.serial||seq!==ftSeq||this.query.trim()!==q)return;
      ftHits=new Map(hits.map(h=>[h.path,h]));
      ftQuery=q;
      draw();
     }catch{}
    },70);
   };

   search.oninput=()=>{this.query=search.value;draw();runFullText();};
   draw();
   if(this.query.trim())runFullText();

   const taskSlot=el(body,'div','zd-project-tasks-slot');
   this.contentEl.scrollTop=0;
   this.leaf.updateHeader();

   try{
    const allTasks=await plugin.getTasks();
    if(request!==this.serial||!taskSlot.isConnected)return;
    const prefix=`projects/${project.dir}/`;
    const openTasks=allTasks.filter(t=>!t.done&&t.path.startsWith(prefix));
    if(openTasks.length){
     const panel=el(taskSlot,'section','zd-panel zd-project-tasks');
     const th=el(panel,'div','zd-section-head');
     el(th,'h2','',`本项目待办 · ${openTasks.length}`);
     const tlist=el(panel,'div','zd-project-task-list');
     for(const t of openTasks.slice(0,8)){
      const r=btn(tlist,'','zd-project-task-row',()=>plugin.openNote(t.path,t.line),'circle');
      const copy=el(r,'span','zd-project-task-copy');
      el(copy,'span','',t.text);
      const docName=t.path.slice(prefix.length).replace(/\.md$/i,'');
      el(copy,'span','zd-muted',docName+(t.due?` · ${t.due}`:''));
     }
     if(openTasks.length>8)el(panel,'p','zd-muted',`还有 ${openTasks.length-8} 项待办，可在工作台首页或对应笔记查看。`);
    }
   }catch{}
  }

  async render(){
   const request=++this.serial;
   if(this.mode==='project'&&this.projectDir){
    await this.renderProjectHub(request);
    return;
   }
   const source=resolve(this.path);
   const projects=this.mode==='projects'||(source?source.basename==='项目总览':this.path.includes('项目总览'));
   if(projects){
    this.mode='projects';
    this.renderProjectsOverview(request);
    return;
   }

   this.mode='knowledge';
   const topic=!!source&&source.path!=='wiki/index.md';
   const main=this.buildShell('knowledge',source?.basename||'');
   const top=el(main,'div','zd-top');
   const crumb=el(top,'nav','zd-crumb');
   btn(crumb,'工作台','zd-link',()=>plugin.openDesk(),'house');
   el(crumb,'span','','/');
   if(topic){
    btn(crumb,'知识索引','zd-link',()=>plugin.openDirectory('wiki/index.md'));
    el(crumb,'span','','/');
   }
   el(crumb,'span','',topic?source.basename.replace(' MOC',''):'知识索引');
   if(source)btn(top,'查看原笔记','zd-search',()=>plugin.openNote(source.path,undefined,true),'file-text');

   const header=el(main,'header','zd-heading');
   const intro=el(header,'div');
   el(intro,'h1','',topic?source.basename.replace(' MOC',''):'知识索引');
   el(intro,'p','zd-date',topic?'主题笔记集中浏览，支持按标题、#标签与正文内容全文检索。':'按研究领域浏览，支持按标题、#标签与正文内容全文检索。');

   const body=el(main,'div','zd-directory-body');
   if(!source){
    const err=el(body,'div','zd-empty');
    el(err,'strong','','未找到目录源文件');
    el(err,'p','',`路径：${this.path}`);
    btn(err,'重新读取','zd-secondary',()=>this.render(),'refresh-cw');
    this.leaf.updateHeader();
    return;
   }

   const loading=el(body,'p','zd-muted','正在读取目录索引…');
   let summaries=new Map(),readWarn='';
   const index=resolve('wiki/index.md');
   if(index){
    try{
     const content=await fastRead(app.vault,index,{timeoutMs:3000});
     if(request!==this.serial)return;
     for(const line of String(content||'').split('\n')){
      const m=line.match(/^- \[\[(.*?)\]\]\s*[—–-]\s*(.*)/);
      if(m){const f=resolve(m[1].split('|')[0]);if(f)summaries.set(f.path,describe(m[2]));}
     }
    }catch(e){
     if(request!==this.serial)return;
     readWarn=e?.message||'读取目录摘要失败';
    }
   }
   if(request!==this.serial)return;
   loading.remove();
   if(readWarn){
    const warn=el(body,'div','zd-timer-error');
    el(warn,'p','zd-error','摘要索引读取异常（已显示文件列表）：'+readWarn);
    btn(warn,'重新读取','zd-link',()=>this.render(),'refresh-cw');
   }

   let files=app.vault.getMarkdownFiles()
    .filter(f=>f.path.startsWith('wiki/')&&!['index','log'].includes(f.basename)&&!f.basename.endsWith('MOC'))
    .map(f=>({file:f,path:f.path,title:f.basename,subtitle:summaries.get(f.path)||'',category:f.path.split('/').length>2?f.path.split('/')[1]:'general'}));
   let missing=[];
   if(topic){
    const links=app.metadataCache.getFileCache(source)?.links||[];
    const wanted=new Set();
    for(const link of links){
     const f=app.metadataCache.getFirstLinkpathDest(link.link.split('#')[0],source.path);
     if(f)wanted.add(f.path);else missing.push(link.displayText||link.link);
    }
    files=files.filter(f=>wanted.has(f.path));
    for(const path of wanted){
     const f=resolve(path);
     if(f&&f.extension==='md'&&path!==source.path&&!files.some(x=>x.path===path)){
      files.push({file:f,path,title:f.basename,subtitle:summaries.get(path)||(path.startsWith('raw/')?'原始资料 · '+f.parent.path:''),category:path.startsWith('wiki/')?(path.split('/').length>2?path.split('/')[1]:'general'):'source'});
     }
    }
   }

   this.items=files;
   const tools=el(body,'div','zd-directory-tools');
   const label=el(tools,'label','zd-library-search');
   const ico=el(label,'span','zd-icon');setIcon(ico,'search');
   const search=el(label,'input');search.type='search';search.placeholder='搜索标题、正文内容或 #标签（如 groot、手部重建）…';search.setAttribute('aria-label','搜索知识笔记');search.value=this.query;
   const sort=el(tools,'select','zd-sort');sort.setAttribute('aria-label','排序方式');
   for(const [value,text] of [['recent','最近更新'],['title','名称排序']]){const o=el(sort,'option','',text);o.value=value;}
   sort.value=this.sort||'recent';
   sort.onchange=()=>{this.sort=sort.value;draw();};

   const filters=el(body,'div','zd-filters');filters.setAttribute('aria-label','知识分类');
   const choices=new Map([['all','全部']]);
   for(const id of Object.keys(LABELS))if(files.some(f=>f.category===id))choices.set(id,LABELS[id]);
   const buttons=[];
   for(const [id,name] of choices){
    const n=id==='all'?files.length:files.filter(f=>f.category===id).length;
    const b=btn(filters,`${name} · ${n}`,'',()=>{this.category=id;draw();});
    buttons.push([id,b]);
   }
   const count=el(body,'p','zd-directory-count');count.setAttribute('role','status');
   const list=el(body,'div','zd-library-list');

   let ftHits=new Map();
   let ftQuery='';
   let ftSeq=0;
   let ftTimer=null;

   const draw=()=>{
    const qRaw=this.query.trim();
    const q=qRaw.toLocaleLowerCase();
    const activeHits=qRaw&&ftQuery===qRaw?ftHits:new Map();
    const matches=files
     .filter(f=>(this.category==='all'||f.category===this.category)&&(!q||activeHits.has(f.path)||(f.title+' '+f.subtitle+' '+(LABELS[f.category]||'')).toLocaleLowerCase().includes(q)))
     .sort((a,b)=>{
      if(q&&this.sort!=='title'){
       const sa=activeHits.get(a.path)?.score||0;
       const sb=activeHits.get(b.path)?.score||0;
       if(sb!==sa)return sb-sa;
      }
      return this.sort==='title'?a.title.localeCompare(b.title,'zh-CN'):(b.file?.stat.mtime||0)-(a.file?.stat.mtime||0)||a.title.localeCompare(b.title,'zh-CN');
     });
    for(const [id,b] of buttons){b.classList.toggle('is-active',id===this.category);b.setAttribute('aria-pressed',String(id===this.category));}
    count.textContent=qRaw?`命中 ${matches.length} 篇笔记（含标签与正文全文）`:`${matches.length} 篇笔记`;
    list.empty();
    if(!matches.length){
     const empty=el(list,'div','zd-empty');
     el(empty,'strong','','没有找到匹配的内容');
     el(empty,'p','','换个关键词、输入 #标签，或清除筛选再找找。');
     btn(empty,'清除筛选','zd-secondary',()=>{this.query='';this.category='all';ftHits=new Map();ftQuery='';search.value='';draw();});
    }
    for(const item of matches){
     const hit=activeHits.get(item.path);
     const b=btn(list,'','zd-library-row',()=>plugin.openNote(item.path));
     b.dataset.path=item.path;
     const copy=el(b,'span','zd-library-copy');
     const kickerRow=el(copy,'span','zd-kicker-row');
     el(kickerRow,'span','zd-card-kicker',LABELS[item.category]||'知识笔记');
     if(hit?.matchedTags?.length)renderTagPills(kickerRow,hit.matchedTags);
     const titleEl=el(copy,'strong','');
     if(hit?.titleSegments?.length)renderHighlighted(titleEl,hit.titleSegments);
     else titleEl.textContent=item.title;
     if(hit?.snippet?.length){
      const snip=el(copy,'span','zd-search-snippet');
      renderHighlighted(snip,hit.snippet);
     }else if(item.subtitle){
      el(copy,'span','zd-card-description',item.subtitle);
     }
     const meta=el(b,'span','zd-card-meta');
     el(meta,'span','','更新于 '+formatRelativeTime(item.file.stat.mtime));
     const arrow=el(meta,'span','zd-icon');setIcon(arrow,'arrow-up-right');
    }
   };

   const runFullText=()=>{
    window.clearTimeout(ftTimer);
    const q=this.query.trim();
    if(!q||!plugin.vaultSearch){ftHits=new Map();ftQuery='';draw();return;}
    const seq=++ftSeq;
    ftTimer=window.setTimeout(async()=>{
     try{
      const hits=await plugin.vaultSearch.search(q,{scope:topic?'all':'wiki',limit:200});
      if(request!==this.serial||seq!==ftSeq||this.query.trim()!==q)return;
      ftHits=new Map(hits.map(h=>[h.path,h]));
      ftQuery=q;
      draw();
     }catch{}
    },70);
   };

   search.oninput=()=>{this.query=search.value;draw();runFullText();};
   draw();
   if(this.query.trim())runFullText();
   if(missing.length){
    const details=el(body,'details','zd-missing');
    el(details,'summary','',`原笔记中还有 ${missing.length} 个待补充链接`);
    el(details,'p','',missing.join('、'));
    btn(details,'查看原笔记','zd-link',()=>plugin.openNote(source.path,undefined,true));
   }
   this.contentEl.scrollTop=0;
   this.leaf.updateHeader();
  }
 }

 plugin.registerView(TYPE,leaf=>new DirectoryView(leaf));
 plugin.addCommand({id:'open-library',name:'打开知识索引',callback:()=>plugin.openDirectory('wiki/index.md')});
 plugin.addCommand({id:'open-projects',name:'打开项目空间',callback:()=>plugin.openDirectory('项目总览')});

 // Keep reading/editing bar mode indicator in sync with Obsidian's live leaf mode.
 const syncReadingMode=leaf=>{
  const view=leaf?.view;
  if(!view?.contentEl)return;
  const bar=view.contentEl.querySelector(':scope > .zd-reading-bar');
  if(!bar)return;
  const mode=view.getMode?.()==='source'?'source':'preview';
  view.containerEl.dataset.zdMode=mode;
  bar.dataset.mode=mode;
  const sw=bar.querySelector('.zd-mode-switch');
  if(sw){
   sw.dataset.mode=mode;
   for(const choice of sw.querySelectorAll('.zd-mode-choice')){
    const active=choice.dataset.modeChoice===mode;
    choice.classList.toggle('is-active',active);
    choice.setAttribute('aria-checked',String(active));
   }
  }
  const propsBtn=bar.querySelector('.zd-props-toggle');
  if(propsBtn){
   const shown=view.contentEl.classList.contains('zd-show-props');
   propsBtn.classList.toggle('is-active',shown);
   propsBtn.setAttribute('aria-pressed',String(shown));
  }
 };

 // Apply a reading skin and persistent navigation to real Markdown leaves, without rewriting notes.
 const decorate=()=>{
  for(const leaf of app.workspace.getLeavesOfType('markdown')){
   const view=leaf.view,file=view.file;
   if(!view.contentEl)continue;
   const eligible=file&&(file.path.startsWith('wiki/')||file.path.startsWith('projects/')&&!file.path.includes('/plugin/')&&!file.path.includes('/设计预览/'));
   view.containerEl.classList.toggle('zd-reading',!!eligible);
   view.contentEl.classList.toggle('zd-reading-content',!!eligible);
   let bar=view.contentEl.querySelector(':scope > .zd-reading-bar');
   if(!eligible){
    delete view.containerEl.dataset.zdMode;
    view.contentEl.classList.remove('zd-show-props');
    bar?.remove();
    view.contentEl.querySelector(':scope > .zd-reading-sidebar')?.remove();
    continue;
   }
   if(bar?.dataset.path===file.path){
    syncReadingMode(leaf);
    continue;
   }
   bar?.remove();view.contentEl.querySelector(':scope > .zd-reading-sidebar')?.remove();

   const daily=file.path.startsWith('projects/个人工作台/日记/');
   const projDir=projectDirOf(file.path);
   const projectSection=file.path.startsWith('projects/')&&!daily;

   const side=document.createElement('aside');
   side.className='zd zd-side zd-reading-sidebar';
   view.contentEl.prepend(side);
   const brand=el(side,'div','zd-brand');
   const sprout=el(brand,'span','zd-icon');setIcon(sprout,'sprout');
   el(brand,'span','','知行之间');
   const nav=el(side,'nav','zd-nav');nav.setAttribute('aria-label','个人空间导航');
   renderNav(nav,plugin,btn,{active:daily?'daily':projectSection?'projects':'knowledge'});
   el(side,'p','zd-side-label','研究领域');
   for(const [title,path] of [['VLA 与具身模型','VLA MOC'],['世界模型','世界模型 MOC'],['数据采集','数据采集 MOC'],['机器人工程','机器人工程 MOC'],['Agent 与工具','Agent 学习 MOC']]){
    btn(side,title,'zd-topic',()=>plugin.openDirectory(path),'circle-small');
   }
   require('./theme').slot(side);

   bar=document.createElement('div');
   bar.className='zd zd-reading-bar';
   bar.dataset.path=file.path;
   view.contentEl.prepend(bar);

   const links=el(bar,'nav','zd-reading-links');links.setAttribute('aria-label','笔记导航');
   btn(links,'工作台','zd-link',()=>plugin.openDesk(),'arrow-left');
   btn(links,daily?'每日记录':projectSection?'项目空间':'知识索引','zd-link',()=>daily?plugin.openDaily():plugin.openDirectory(projectSection?'项目总览':'wiki/index.md'),daily?'calendar-days':projectSection?'folder-open':'book-open');
   if(projDir){
    el(links,'span','zd-reading-sep','/');
    btn(links,projectTitleOf(projDir),'zd-link zd-reading-project',()=>plugin.openProject(projDir));
   }
   const displayTitle=projDir&&file.basename==='_context'?'项目上下文':file.basename;
   el(links,'span','zd-reading-title',displayTitle);

   const actions=el(bar,'div','zd-reading-actions');
   if(daily){
    for(const [n,ico] of [[-1,'chevron-left'],[1,'chevron-right']]){
     const b=btn(actions,'','zd-link',async()=>{const d=bjShiftDay(file.basename,n);await plugin.openNote((await plugin.ensureDaily(d)).path);},ico);
     b.setAttribute('aria-label',n<0?'前一天':'后一天');
    }
   }

   if(projDir){
    const proj=plugin.projectFiles().find(p=>p.dir===projDir);
    const siblings=(proj?.docs||[]).filter(d=>d.path!==file.path);
    if(siblings.length){
     const sibSelect=el(actions,'select','zd-reading-sections zd-reading-siblings');
     sibSelect.setAttribute('aria-label','切换同项目文档');
     const first=el(sibSelect,'option','',`同项目文档 (${siblings.length})`);
     first.value='';
     for(const doc of siblings){
      const o=el(sibSelect,'option','',doc.isContext?'项目上下文 (_context)':(doc.folder?`${doc.folder} / ${doc.basename}`:doc.basename));
      o.value=doc.path;
     }
     sibSelect.onchange=()=>{
      if(sibSelect.value){
       const target=sibSelect.value;
       sibSelect.value='';
       void plugin.openNote(target);
      }
     };
    }
   }

   const headings=app.metadataCache.getFileCache(file)?.headings?.filter(h=>h.level===2)||[];
   if(headings.length){
    const select=el(actions,'select','zd-reading-sections');
    select.setAttribute('aria-label','跳转到章节');
    el(select,'option','','跳转章节');
    for(const h of headings){const o=el(select,'option','',h.heading);o.value=h.heading;}
    select.onchange=()=>{if(select.value!=='跳转章节')(plugin.sectionNavigation=app.workspace.openLinkText(file.path+'#'+select.value,file.path,false));};
   }

   const propsBtn=btn(actions,'属性','zd-link zd-props-toggle',()=>{
    const shown=view.contentEl.classList.toggle('zd-show-props');
    propsBtn.classList.toggle('is-active',shown);
    propsBtn.setAttribute('aria-pressed',String(shown));
   },'sliders-horizontal');
   propsBtn.title='在编辑时显示或隐藏 YAML 属性';

   const modeSwitch=el(actions,'div','zd-mode-switch');
   modeSwitch.setAttribute('role','radiogroup');
   modeSwitch.setAttribute('aria-label','切换阅读或编辑模式');
   modeSwitch.title='切换阅读 / 编辑（快捷键 ⌘E）';
   el(modeSwitch,'span','zd-mode-thumb');
   const setMode=async target=>{
    if(view.getMode?.()===target)return;
    app.workspace.setActiveLeaf(leaf,{focus:true});
    await leaf.setViewState({type:'markdown',state:{...view.getState(),mode:target}});
    syncReadingMode(leaf);
    if(target==='source')queueMicrotask(()=>view.editor?.focus?.());
   };
   const readChoice=btn(modeSwitch,'阅读','zd-mode-choice',()=>setMode('preview'),'book-open');
   readChoice.setAttribute('role','radio');
   readChoice.dataset.modeChoice='preview';
   const editChoice=btn(modeSwitch,'编辑','zd-mode-choice',()=>setMode('source'),'pencil-line');
   editChoice.setAttribute('role','radio');
   editChoice.dataset.modeChoice='source';

   syncReadingMode(leaf);
  }
 };

 const routeLink=event=>{
  if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  const inClaudian=Boolean(event.target.closest?.('[data-type="claudian-view"], .claudian-messages'));
  const a=event.target.closest?.('a');
  if(a){
   const href=a.dataset?.href||a.getAttribute('href')||'';
   if(a.classList.contains('internal-link')){
    if(!href||href.includes('#'))return;
    const source=app.workspace.getActiveFile()?.path||'知识库首页.md';
    const f=app.metadataCache.getFirstLinkpathDest(href,source);
    if(!f)return;
    if(plugin.isDirectory(f.path)||f.path==='知识库首页.md'){
     event.preventDefault();event.stopImmediatePropagation();
     (f.path==='知识库首页.md'?plugin.openDesk():plugin.openDirectory(f.path)).catch(e=>new Notice(e.message));
     return;
    }
    if(inClaudian&&f.extension==='md'){
     event.preventDefault();event.stopImmediatePropagation();
     plugin.openNote(f.path).catch(e=>new Notice(e.message));
     return;
    }
    return;
   }
   if(inClaudian&&/^file:\/\//i.test(href)){
    const basePath=app.vault.adapter?.getBasePath?.()||'';
    const resolved=resolveVaultFileHref(href,basePath);
    if(resolved&&resolved.path.endsWith('.md')){
     const f=app.vault.getAbstractFileByPath(resolved.path);
     if(f){
      event.preventDefault();event.stopImmediatePropagation();
      plugin.openNote(f.path,resolved.line).catch(e=>new Notice(e.message));
      return;
     }
    }
   }
   return;
  }
  if(inClaudian){
   const code=event.target.closest?.('code');
   if(code&&!code.closest('pre')){
    const raw=(code.textContent||'').trim().replace(/^\.\//,'');
    if(raw&&raw.endsWith('.md')&&!raw.includes('\n')){
     const f=app.vault.getAbstractFileByPath(raw)||app.metadataCache.getFirstLinkpathDest(raw,'知识库首页.md');
     if(f&&f.extension==='md'){
      event.preventDefault();event.stopImmediatePropagation();
      plugin.openNote(f.path).catch(e=>new Notice(e.message));
     }
    }
   }
  }
 };
 document.addEventListener('click',routeLink,true);
 plugin.register(()=>document.removeEventListener('click',routeLink,true));
 plugin.decorateNotes=decorate;

 let refreshTimer=null;
 const scheduleDirectoryRefresh=file=>{
  if(file?.path&&!(file.path.startsWith('projects/')||file.path.startsWith('wiki/')))return;
  window.clearTimeout(refreshTimer);
  refreshTimer=window.setTimeout(()=>plugin.refreshDirectories({preserveTyping:true}),260);
 };
 plugin.register(()=>window.clearTimeout(refreshTimer));
 plugin.registerEvent(app.vault.on('create',scheduleDirectoryRefresh));
 plugin.registerEvent(app.vault.on('delete',scheduleDirectoryRefresh));
 plugin.registerEvent(app.vault.on('rename',scheduleDirectoryRefresh));
 plugin.registerEvent(app.workspace.on('active-leaf-change',decorate));
 plugin.registerEvent(app.workspace.on('file-open',decorate));
 plugin.registerEvent(app.workspace.on('layout-change',()=>{
  for(const leaf of app.workspace.getLeavesOfType('markdown'))syncReadingMode(leaf);
 }));
 plugin.registerEvent(app.metadataCache.on('changed',file=>{
  for(const leaf of app.workspace.getLeavesOfType('markdown')){
   if(leaf.view.file?.path===file.path)leaf.view.contentEl.querySelector(':scope > .zd-reading-bar')?.remove();
  }
  decorate();
 }));
 plugin.register(()=>{
  for(const leaf of app.workspace.getLeavesOfType('markdown')){
   const view=leaf.view;
   if(!view?.containerEl?.removeClass||!view.contentEl?.removeClass)continue;
   view.containerEl.removeClass('zd-reading');
   delete view.containerEl.dataset.zdMode;
   view.contentEl.removeClass('zd-reading-content','zd-show-props');
   view.contentEl.querySelector(':scope > .zd-reading-bar')?.remove();
   view.contentEl.querySelector(':scope > .zd-reading-sidebar')?.remove();
  }
 });
 app.workspace.onLayoutReady(decorate);
};
