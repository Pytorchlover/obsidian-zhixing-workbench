'use strict';
const {renderNav}=require('./sidebar-nav');
const {Plugin, ItemView, Modal, MarkdownRenderChild, Notice, FuzzySuggestModal, PluginSettingTab, Setting, setIcon, moment} = require('obsidian');
const {TimerAlert}=require('./timer-alert');
const {fastRead,withTimeout}=require('./fast-read');
const {discoverProjects,collectRecentNotes,formatRelativeTime}=require('./projects-core');
const {createVaultSearch}=require('./vault-search');
const {bjToday,bjTimeHm,bjHeadingDate,bjWeekBounds}=require('./beijing-time');
const VIEW = 'zhixing-research-desk';
const DAILY = 'projects/个人工作台/日记';
const HOME = '知识库首页.md';
const defaults = () => ({durations:{focus:25,short:5,long:15},openOnStartup:true,timerSound:true,pendingTimerAlert:null,pinnedProjects:[],timer:{phase:'focus',state:'idle',remainingMs:1500000,totalMs:1500000,endsAt:null,id:null,label:''}});
const today = () => bjToday();
const safeText = value => String(value || '').replace(/<!--[^]*?-->/g,'').replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g,'$2').replace(/\[\[([^\]]+)\]\]/g,'$1').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/[*`]/g,'');
const el = (parent,tag,cls,text) => parent.createEl(tag,{cls,text});
function icon(parent,name){const s=el(parent,'span','zd-icon');setIcon(s,name);return s;}
function button(parent,text,cls,fn,iconName){const b=el(parent,'button','zd-btn '+(cls||''));b.type='button';if(iconName)icon(b,iconName);if(text)el(b,'span','',text);if(fn)b.addEventListener('click',fn);return b;}
function appendSection(data,heading,line){
  const eol=data.includes('\r\n')?'\r\n':'\n',lines=data.split(/\r?\n/),headings=[];let fence=null;
  for(let i=0;i<lines.length;i++){const match=lines[i].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);if(match){if(!fence)fence={char:match[1][0],length:match[1].length};else if(match[1][0]===fence.char&&match[1].length>=fence.length&&!match[2].trim())fence=null;continue;}if(!fence&&/^#{1,2} /.test(lines[i]))headings.push(i);}
  const start=headings.find(i=>lines[i]==='## '+heading);
  if(start===undefined)return data.replace(/\s*$/,'')+eol+eol+'## '+heading+eol+eol+line.replace(/\r?\n/g,eol)+eol;
  let end=headings.find(i=>i>start)??lines.length;
  while(end>start+1&&!lines[end-1].trim())end--;
  lines.splice(end,0,...line.split(/\r?\n/));return lines.join(eol);
}
function replaceTask(content,task,done){
  const lines=content.split('\n');let at=task.line;
  if(lines[at]!==task.raw){const found=lines.flatMap((s,i)=>s===task.raw?[i]:[]);if(found.length!==1)throw new Error('源任务已变化，请刷新后重试。');at=found[0];}
  if(!/^\s*[-*+] \[[ xX]\]/.test(lines[at]))throw new Error('任务状态已变化，请刷新。');
  lines[at]=lines[at].replace(/^(\s*[-*+] \[)[ xX](\])/,'$1'+(done?'x':' ')+'$2');
  return lines.join('\n');
}
function renderSegments(parent,segments){
  for(const seg of segments||[]){
    if(!seg?.text)continue;
    if(seg.hit)el(parent,'mark','zd-search-hit',seg.text);
    else parent.appendText(seg.text);
  }
}
const ModalBase=Modal||class{};
class WorkbenchSearchModal extends ModalBase{
  constructor(plugin,initialQuery=''){
    super(plugin.app);
    this.plugin=plugin;
    this.query=String(initialQuery||'');
    this.scope='all';
    this.results=[];
    this.selected=0;
    this.seq=0;
    this.timer=null;
  }
  onOpen(){
    this.modalEl.addClass('zd-daily-modal','zd-search-modal');
    this.contentEl.empty();
    const head=el(this.contentEl,'div','zd-search-head');
    const box=el(head,'label','zd-search-input-wrap');
    icon(box,'search');
    this.input=el(box,'input','zd-search-input');
    this.input.type='search';
    this.input.placeholder='搜索标题、正文内容或 #标签（如 groot、双目、例会）…';
    this.input.setAttribute('aria-label','工作台全文搜索');
    this.input.value=this.query;

    const scopes=el(this.contentEl,'div','zd-search-scopes');
    scopes.setAttribute('role','tablist');
    scopes.setAttribute('aria-label','搜索范围');
    this.scopeBtns={};
    for(const [id,label] of [['all','全部'],['wiki','知识库'],['project','项目'],['clipping','原始剪藏']]){
      const b=button(scopes,label,'zd-search-scope',()=>{this.scope=id;this.syncScopes();this.runSearch(true);});
      b.setAttribute('role','tab');
      this.scopeBtns[id]=b;
    }
    this.syncScopes();

    this.status=el(this.contentEl,'div','zd-search-status');
    this.status.setAttribute('role','status');
    this.list=el(this.contentEl,'div','zd-search-results');
    const foot=el(this.contentEl,'div','zd-search-foot');
    el(foot,'span','zd-muted','↑↓ 切换 · Enter 打开阅读 · Shift+Enter 定位命中行 · 支持 #标签 精准筛选');

    this.input.addEventListener('input',()=>{
      this.query=this.input.value;
      this.scheduleSearch();
    });
    this.input.addEventListener('keydown',e=>{
      if(e.key==='ArrowDown'){e.preventDefault();this.moveSelection(1);}
      else if(e.key==='ArrowUp'){e.preventDefault();this.moveSelection(-1);}
      else if(e.key==='Enter'){
        e.preventDefault();
        const item=this.results[this.selected];
        if(item)this.choose(item,e.shiftKey);
      }else if(e.key==='Escape'){
        this.close();
      }
    });

    queueMicrotask(()=>this.input.focus());
    void this.plugin.vaultSearch?.ensureFresh?.();
    this.runSearch(true);
  }
  onClose(){
    window.clearTimeout(this.timer);
    this.seq++;
    this.contentEl.empty();
  }
  syncScopes(){
    for(const [id,b] of Object.entries(this.scopeBtns)){
      const active=id===this.scope;
      b.classList.toggle('is-active',active);
      b.setAttribute('aria-selected',String(active));
    }
  }
  scheduleSearch(){
    window.clearTimeout(this.timer);
    this.timer=window.setTimeout(()=>this.runSearch(false),60);
  }
  moveSelection(delta){
    if(!this.results.length)return;
    this.selected=(this.selected+delta+this.results.length)%this.results.length;
    const rows=this.list.querySelectorAll('.zd-search-item');
    rows.forEach((row,idx)=>row.classList.toggle('is-selected',idx===this.selected));
    rows[this.selected]?.scrollIntoView({block:'nearest'});
  }
  choose(item,jumpToLine=false){
    this.close();
    const line=jumpToLine&&item.matchLine!==undefined?item.matchLine:undefined;
    void this.plugin.openNote(item.path,line);
  }
  recentFallback(){
    const md=this.app.vault.getMarkdownFiles();
    if(this.scope==='clipping'){
      return md.filter(f=>f.path.startsWith('raw/clippings/'))
        .sort((a,b)=>(b.stat?.mtime||0)-(a.stat?.mtime||0))
        .slice(0,10)
        .map(f=>({path:f.path,title:f.basename,scope:'clipping',badge:'原始剪藏',folder:'',mtime:f.stat?.mtime||0,matchedTags:[],tags:[],snippet:[],preview:''}));
    }
    const recentScope=this.scope==='wiki'?'wiki':this.scope==='project'?'project':'all';
    return collectRecentNotes(md,{scope:recentScope,limit:10}).map(n=>({
      path:n.path,
      title:n.title,
      scope:n.kind||'wiki',
      badge:n.badge,
      folder:'',
      mtime:n.mtime,
      matchedTags:[],
      tags:[],
      snippet:[],
      preview:''
    }));
  }
  async runSearch(immediate){
    const seq=++this.seq;
    const q=this.query.trim();
    if(!q){
      this.results=this.recentFallback();
      this.selected=0;
      this.status.textContent=this.results.length?'最近更新 · 输入任意关键词或 #标签 检索全文':'暂无最近笔记';
      this.renderList(false);
      return;
    }
    if(this.plugin.vaultSearch&&this.plugin.vaultSearch.size()===0){
      this.status.textContent='正在建立全文与标签索引…';
    }
    try{
      const hits=await this.plugin.vaultSearch.search(q,{scope:this.scope,limit:35});
      if(seq!==this.seq)return;
      this.results=hits;
      this.selected=0;
      this.status.textContent=hits.length
        ?`共命中 ${hits.length}${hits.length>=35?'+':''} 篇笔记（按标题、标签与正文相关度排序）`
        :`没有找到与「${q}」匹配的标题、标签或正文内容`;
      this.renderList(true);
    }catch(e){
      if(seq!==this.seq)return;
      this.status.textContent='搜索失败：'+(e?.message||'未知错误');
    }
  }
  renderList(isQuery){
    this.list.empty();
    if(!this.results.length){
      const empty=el(this.list,'div','zd-empty');
      el(empty,'strong','',isQuery?'没有找到匹配结果':'暂无内容');
      el(empty,'p','',isQuery?'可以尝试换个关键词、切换范围标签，或直接输入 #标签名 筛选。':'开始写笔记后会自动出现在这里。');
      return;
    }
    this.results.forEach((item,idx)=>{
      const row=el(this.list,'button','zd-search-item'+(idx===this.selected?' is-selected':''));
      row.type='button';
      row.dataset.path=item.path;
      row.addEventListener('mouseenter',()=>{
        this.selected=idx;
        this.list.querySelectorAll('.zd-search-item').forEach((r,i)=>r.classList.toggle('is-selected',i===idx));
      });
      row.addEventListener('click',e=>this.choose(item,e.shiftKey));

      const top=el(row,'div','zd-search-item-meta');
      const badgeCls=item.scope==='project'?'zd-note-badge is-project':item.scope==='clipping'?'zd-note-badge is-clipping':'zd-note-badge is-wiki';
      el(top,'span',badgeCls,item.badge||'笔记');
      if(item.folder&&item.folder!==item.badge&&item.folder!=='clippings'){
        el(top,'span','zd-search-folder',item.folder);
      }
      const tagList=item.matchedTags?.length?item.matchedTags.slice(0,4):(item.tags||[]).slice(0,2);
      if(tagList.length){
        const tagWrap=el(top,'span','zd-search-tags');
        const matchedSet=new Set(item.matchedTags||[]);
        for(const t of tagList){
          el(tagWrap,'span','zd-search-tag'+(matchedSet.has(t)?' is-hit':''),'#'+t);
        }
      }
      if(item.mtime)el(top,'span','zd-search-time',formatRelativeTime(item.mtime));

      const titleEl=el(row,'strong','zd-search-item-title');
      if(item.titleSegments?.length)renderSegments(titleEl,item.titleSegments);
      else titleEl.textContent=item.title;

      if(item.snippet?.length){
        const snipEl=el(row,'p','zd-search-snippet');
        renderSegments(snipEl,item.snippet);
      }else if(item.preview){
        el(row,'p','zd-search-snippet is-preview',item.preview);
      }
    });
  }
}
class NotePicker extends FuzzySuggestModal{
  constructor(plugin,items,title){super(plugin.app);this.items=items;this.plugin=plugin;this.setPlaceholder(title);}
  getItems(){return this.items;}
  getItemText(item){return item.title||item.basename;}
  onChooseItem(item){this.plugin.openNote(item.path);}
}
class DeskView extends ItemView{
  constructor(leaf,plugin){super(leaf);this.plugin=plugin;}
  getViewType(){return VIEW;}
  getDisplayText(){return '知行之间 · 工作台';}
  getIcon(){return 'sprout';}
  async onOpen(){this.contentEl.empty();this.contentEl.addClass('zd-view');this.desk=new Desk(this.contentEl,this.plugin);this.desk.mount();}
  async onClose(){this.desk?.destroy();this.contentEl.removeClass('zd-view','zd-host');}
}
class DeskBlock extends MarkdownRenderChild{
  constructor(el,plugin){super(el);this.plugin=plugin;}
  onload(){this.desk=new Desk(this.containerEl,this.plugin);this.desk.mount();}
  onunload(){this.desk?.destroy();}
}
class Desk{
  constructor(host,plugin){this.host=host;this.plugin=plugin;this.tab='today';this.recentScope='all';this.disposed=false;this.requestId=0;}
  mount(){
    this.plugin.desks.add(this);this.host.addClass('zd-host');this.host.empty();this.root=el(this.host,'div','zd');
    const side=el(this.root,'aside','zd-side');const brand=el(side,'div','zd-brand');icon(brand,'sprout');el(brand,'span','','知行之间');
    const nav=el(side,'nav','zd-nav');nav.setAttribute('aria-label','工作台导航');
    this.homeNav=renderNav(nav,this.plugin,button,{active:'desk',actions:{desk:()=>this.selectTab('today')},run:fn=>this.act(fn)}).desk;
    el(side,'p','zd-side-label','研究领域');
    for(const [label,link] of [['VLA 与具身模型','VLA MOC'],['世界模型','世界模型 MOC'],['数据采集','数据采集 MOC'],['机器人工程','机器人工程 MOC'],['Agent 与工具','Agent 学习 MOC']])button(side,label,'zd-topic',()=>this.plugin.openNote(link),'circle-small');
    const sf=el(side,'div','zd-side-foot');el(sf,'span','zd-avatar','我');el(sf,'span','','我的本地知识库');require('./theme').mount(sf);
    const main=el(this.root,'main','zd-main');const top=el(main,'div','zd-top');const crumb=el(top,'div','zd-crumb');icon(crumb,'house');el(crumb,'span','','个人空间 / 工作台');
    button(top,'搜索笔记','zd-search',()=>this.plugin.openWorkbenchSearch(),'search');
    const heading=el(main,'header','zd-heading');const intro=el(heading,'div');el(intro,'h1','','把今天，留给重要的事。');this.date=el(intro,'p','zd-date');
    button(heading,'记录今天','zd-secondary',()=>this.act(()=>this.plugin.openDaily()),'plus');
    const work=el(main,'div','zd-work');const tasks=el(work,'section','zd-panel zd-tasks');const th=el(tasks,'div','zd-section-head');el(th,'h2','','今日重点');this.summary=el(th,'span','zd-muted');
    const tabs=el(tasks,'div','zd-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','任务筛选');this.tabs={};
    for(const [id,label] of [['today','今天'],['all','待完成'],['done','已完成'],['week','本周']]){const b=button(tabs,label,'',()=>this.selectTab(id));b.setAttribute('role','tab');this.tabs[id]=b;}
    this.taskList=el(tasks,'div','zd-task-list');this.taskList.setAttribute('aria-live','polite');
    const form=el(tasks,'form','zd-add-form');const inputLabel=el(form,'label','zd-input-label','下一件事');this.input=el(form,'input','zd-input');this.input.id='zd-task-'+Math.random().toString(36).slice(2);inputLabel.htmlFor=this.input.id;this.input.type='text';this.input.placeholder='写下要完成的一件事…';this.input.maxLength=500;this.input.setAttribute('aria-label','新任务内容');
    const addrow=el(form,'div','zd-add-options');const dateLabel=el(addrow,'label','','计划日期');this.due=el(dateLabel,'input','zd-due');this.due.type='date';this.due.value=today();this.due.setAttribute('aria-label','任务计划日期');
    this.addButton=button(addrow,'添加待办','zd-primary',null,'plus');this.addButton.type='submit';this.formMessage=el(form,'p','zd-form-message');this.formMessage.setAttribute('role','status');
    form.addEventListener('submit',async event=>{event.preventDefault();if(this.addButton.disabled)return;this.addButton.disabled=true;this.formMessage.textContent='';this.formMessage.removeClass('zd-error');try{await this.plugin.addTask(this.input.value,this.due.value);this.input.value='';this.formMessage.textContent='已保存到今天的记录';this.selectTab(this.due.value&&this.due.value>today()?'all':'today');}catch(e){this.formMessage.textContent=e.message;this.formMessage.addClass('zd-error');}finally{this.addButton.disabled=false;}});
    this.makeTimer(work);
    const lower=el(main,'div','zd-lower');const projects=el(lower,'section','zd-panel zd-projects');const ph=el(projects,'div','zd-section-head');el(ph,'h2','','项目空间');button(ph,'查看全部','zd-link',()=>this.plugin.pickProjects(),'arrow-up-right');this.projects=el(projects,'div','zd-project-list');
    const knowledge=el(lower,'section','zd-knowledge');const kh=el(knowledge,'div','zd-section-head');el(kh,'h2','','最近更新');
    const scopeTabs=el(kh,'div','zd-recent-tabs');scopeTabs.setAttribute('role','tablist');scopeTabs.setAttribute('aria-label','最近更新范围');this.recentTabBtns={};
    for(const [id,label] of [['all','全部'],['project','项目'],['wiki','知识']]){const b=button(scopeTabs,label,'',()=>{this.recentScope=id;this.renderNotes();});b.setAttribute('role','tab');this.recentTabBtns[id]=b;}
    this.notes=el(knowledge,'div','zd-note-list');
    const links=el(knowledge,'div','zd-quick-links');for(const [label,path] of [['全库目录','wiki/index.md'],['项目空间','项目总览'],['学习路线','学习路线']])button(links,label,'',()=>this.plugin.openNote(path),'arrow-up-right');
    const hubRow=el(main,'div','zd-lower zd-hub-strip');
    const bmPanel=el(hubRow,'section','zd-panel zd-desk-bookmarks');
    const bmh=el(bmPanel,'div','zd-section-head');el(bmh,'h2','','常用直达与平台凭据');button(bmh,'管理全部','zd-link',()=>this.plugin.openBookmarks?.(),'arrow-up-right');
    this.deskBookmarks=el(bmPanel,'div','zd-desk-bookmark-grid');
    const gpuPanel=el(hubRow,'section','zd-panel zd-desk-gpu');
    const gpuh=el(gpuPanel,'div','zd-section-head');el(gpuh,'h2','','集群算力');button(gpuh,'监控面板','zd-link',()=>this.plugin.openGpuMonitor?.(),'arrow-up-right');
    this.deskGpu=el(gpuPanel,'div','zd-desk-gpu-body');
    this.gpuUnsub=this.plugin.gpuMonitor?.subscribe(()=>this.renderDeskGpu());
    this.bmUnsub=this.plugin.bookmarksService?.subscribe(()=>this.renderDeskBookmarks());
    this.refresh();this.updateTimer();
  }
  async act(fn){try{await fn();}catch(e){new Notice('未完成：'+e.message);}}
  selectTab(tab){this.tab=tab;this.refresh();}
  async refresh(){
    const request=++this.requestId;try{
      const all=await this.plugin.getTasks();if(this.disposed||request!==this.requestId)return;
      this.date.textContent=bjHeadingDate();
      const day=today(),{start:weekStart,end:weekEnd}=bjWeekBounds();
      const todayTasks=all.filter(t=>!t.done&&((t.due&&t.due<=day)||(!t.due&&t.path===`${DAILY}/${day}.md`)||/(?:^|\s)#(?:today|今日)(?:\s|$)/.test(t.raw)));
      const lists={today:todayTasks,all:all.filter(t=>!t.done),done:all.filter(t=>t.done),week:all.filter(t=>!t.done&&((t.due&&t.due<=weekEnd)||!t.due&&t.path.startsWith(DAILY+'/')&&t.path.slice(-13,-3)>=weekStart&&t.path.slice(-13,-3)<=weekEnd))};
      this.summary.textContent=`${todayTasks.length} 项今日待办`;
      for(const [id,b] of Object.entries(this.tabs)){b.classList.toggle('is-active',id===this.tab);b.setAttribute('aria-selected',String(id===this.tab));b.querySelector('span').textContent=({today:'今天',all:'待完成',done:'已完成',week:'本周'})[id]+` · ${lists[id].length}`;}
      this.taskList.empty();const visible=lists[this.tab];
      if(!visible.length){const empty=el(this.taskList,'div','zd-empty');icon(empty,'leaf');el(empty,'strong','',this.tab==='today'?'今天还没有安排任务':this.tab==='done'?'完成的事，会出现在这里':'这里暂时没有待办');el(empty,'p','',this.tab==='today'?'写下下一步，或者从「待完成」里挑一件。':'任务保存在项目或知识笔记中，工作台会自动汇总。');}
      visible.slice(0,40).forEach(t=>this.renderTask(t));
      if(visible.length>40)el(this.taskList,'p','zd-muted',`当前显示前 40 项；全部 ${visible.length} 项可到源笔记查看。`);
      this.renderProjects();this.renderNotes();this.renderDeskBookmarks();this.renderDeskGpu();
    }catch(e){if(!this.disposed){this.taskList.empty();el(this.taskList,'p','zd-error','读取任务失败：'+e.message);button(this.taskList,'重新读取','zd-link',()=>this.refresh());}}
  }
  async renderDeskBookmarks(){
    if(!this.deskBookmarks||this.disposed||!this.plugin.bookmarksService)return;
    const all=await this.plugin.bookmarksService.loadAll();
    if(this.disposed||!this.deskBookmarks.isConnected)return;
    this.deskBookmarks.empty();
    const pinned=all.filter(x=>x.pinned).slice(0,6);
    if(!pinned.length){el(this.deskBookmarks,'p','zd-muted','在「常用导航」中置顶网址或平台后，会显示在这里。');return;}
    for(const item of pinned){
      const card=el(this.deskBookmarks,'div','zd-desk-bm-item');
      const link=el(card,'a','zd-desk-bm-link',item.title);
      link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';
      const meta=el(card,'div','zd-desk-bm-meta');
      el(meta,'span','zd-muted',item.env?`${item.category} · ${item.env}`:item.category);
      if(item.hasSecret){
        button(meta,'复制密码','zd-link',()=>{
          const secret=this.plugin.bookmarksService.getPassword(item.id);
          if(!secret){new Notice('请先在常用导航中配置密码');return;}
          require('electron').clipboard.writeText(secret);
          new Notice(`已复制 ${item.title} 的密码`);
        },'key');
      }
    }
  }
  renderDeskGpu(){
    if(!this.deskGpu||this.disposed||!this.plugin.gpuMonitor)return;
    this.deskGpu.empty();
    const snap=this.plugin.gpuMonitor.getSnapshot();
    const sum=snap.summary;
    if(!sum.total_gpus&&!snap.scanning){
      el(this.deskGpu,'p','zd-muted','点击探测 ~/.ssh/config 中的 GPU 服务器状态。');
      button(this.deskGpu,'立即探测集群','zd-secondary',()=>this.plugin.gpuMonitor.rescan(),'cpu');
      return;
    }
    if(snap.scanning&&!sum.total_gpus){
      el(this.deskGpu,'p','zd-muted','正在并发探测 SSH 算力主机…');
      return;
    }
    const stat=el(this.deskGpu,'div','zd-desk-gpu-stat');
    el(stat,'strong','',`真·空闲 ${sum.ready_gpus} / ${sum.total_gpus} 卡`);
    el(stat,'span','zd-muted',`${sum.online_nodes} 节点在线 · 显存 ${sum.vram_pct}%`);
    const track=el(this.deskGpu,'div','zd-gpu-bar-track');
    const fill=el(track,'div','zd-gpu-bar-fill');
    fill.style.width=`${Math.min(100,Math.max(0,sum.vram_pct))}%`;
    const actions=el(this.deskGpu,'div','zd-quick-links');
    button(actions,'刷新状态','',()=>this.plugin.gpuMonitor.pollActive(),'refresh-cw');
    button(actions,'打开详情','',()=>this.plugin.openGpuMonitor(),'cpu');
  }
  renderTask(task){
    const row=el(this.taskList,'div','zd-task'+(task.done?' is-done':''));const check=el(row,'input','zd-check');check.type='checkbox';check.checked=task.done;check.setAttribute('aria-label',(task.done?'重新打开任务：':'完成任务：')+task.text);
    check.addEventListener('change',async()=>{check.disabled=true;try{await this.plugin.toggleTask(task,check.checked);row.addClass('zd-task-saved');await this.refresh();}catch(e){check.checked=task.done;new Notice(e.message);this.refresh();}finally{check.disabled=false;}});
    const info=el(row,'div','zd-task-info');button(info,task.text,'zd-task-title',()=>this.plugin.openNote(task.path,task.line));
    const meta=el(info,'div','zd-task-meta');el(meta,'span','',task.project);if(task.due)el(meta,'span',task.due<today()&&!task.done?'zd-overdue':'',task.due<today()&&!task.done?'逾期 · '+task.due:task.due===today()?'今天':task.due);
    const focus=button(row,'','zd-task-focus',()=>this.act(()=>this.plugin.setFocus(task.text)),'timer');focus.setAttribute('aria-label','专注此任务：'+task.text);focus.title='设为专注任务';
  }
  renderProjects(){
    this.projects.empty();const all=this.plugin.projectFiles();
    for(const project of all.slice(0,4)){
      const b=button(this.projects,'','zd-project',()=>this.plugin.openProject?this.plugin.openProject(project.dir):this.plugin.openNote(project.path));
      const code=el(b,'span','zd-project-icon');icon(code,project.dir.includes('Ego')||project.dir.includes('无界')?'scan-eye':project.dir.includes('OpenPI')?'brain-circuit':project.dir.includes('出书')?'book-open':'folder-kanban');
      const desc=el(b,'span','zd-project-copy');
      const titleRow=el(desc,'span','zd-project-title-row');
      el(titleRow,'strong','',project.title);
      if(project.pinned){const pin=el(titleRow,'span','zd-pin-tag');icon(pin,'pin');}
      const latest=project.latestDoc;
      const latestLabel=latest?`最近：${latest.basename==='_context'?'项目上下文':latest.basename}`:project.subtitle;
      el(desc,'span','zd-project-sub',latestLabel);
      const right=el(b,'span','zd-project-side-meta');
      el(right,'span','zd-project-count',`${project.docCount} 篇`);
      if(project.lastUpdated)el(right,'span','zd-project-time',formatRelativeTime(project.lastUpdated));
      icon(b,'arrow-right');
    }
    if(!all.length)el(this.projects,'p','zd-muted','在 projects/ 下创建项目目录与笔记后，会显示在这里。');
  }
  renderNotes(){
    for(const [id,b] of Object.entries(this.recentTabBtns||{})){
      b.classList.toggle('is-active',id===this.recentScope);
      b.setAttribute('aria-selected',String(id===this.recentScope));
    }
    this.notes.empty();
    const notes=collectRecentNotes(this.plugin.app.vault.getMarkdownFiles(),{
      getFrontmatter:f=>this.plugin.app.metadataCache.getFileCache(f)?.frontmatter,
      scope:this.recentScope,
      limit:6
    });
    if(!notes.length){
      el(this.notes,'p','zd-muted','当前分类下还没有最近更新的笔记。');
      return;
    }
    for(const item of notes){
      const b=button(this.notes,'','zd-note',()=>this.plugin.openNote(item.path));
      const copy=el(b,'span','zd-note-copy');
      const meta=el(copy,'span','zd-note-meta');
      el(meta,'span','zd-note-badge '+(item.source==='project'?'is-project':'is-wiki'),item.badge);
      if(item.mtime)el(meta,'span','zd-note-time',formatRelativeTime(item.mtime));
      el(copy,'span','zd-note-title',item.title);
      icon(b,'arrow-up-right');
    }
  }
  makeTimer(work){
    const panel=el(work,'section','zd-focus');const top=el(panel,'div','zd-focus-head');el(top,'h2','','留一段专注');this.timerMode=el(top,'span','zd-mode');
    const phases=el(panel,'div','zd-phases');phases.setAttribute('aria-label','专注模式');this.phaseButtons={};
    for(const [phase,label] of [['focus','专注'],['short','短休'],['long','长休']]){this.phaseButtons[phase]=button(phases,label,'',()=>this.act(()=>this.plugin.changePhase(phase)));}
    this.ring=el(panel,'div','zd-ring');this.ringInner=el(this.ring,'div','zd-ring-inner');this.time=el(this.ringInner,'div','zd-time');this.time.setAttribute('role','timer');this.time.setAttribute('aria-label','剩余时间');this.timerHint=el(this.ringInner,'p','');
    this.target=el(panel,'p','zd-focus-target');this.target.title='点击任务右侧的计时图标，可设为专注内容';
    const actions=el(panel,'div','zd-timer-actions');this.timerButton=button(actions,'开始专注','zd-primary',()=>this.act(()=>this.plugin.timerAction()),'play');
    this.reset=button(actions,'','zd-reset',()=>this.act(()=>this.plugin.resetTimer()),'rotate-ccw');this.reset.setAttribute('aria-label','重置计时器');this.reset.title='重置计时器';
    this.focusFoot=el(panel,'p','zd-focus-foot');this.timerError=el(panel,'div','zd-timer-error');this.timerError.setAttribute('role','status');
  }
  updateTimer(){
    if(this.disposed||!this.root?.isConnected||(typeof document!=='undefined'&&document.hidden))return;
    const t=this.plugin.data.timer;const ms=this.plugin.remaining();const sec=Math.ceil(ms/1000),min=Math.floor(sec/60);this.time.textContent=String(min).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
    this.timerMode.textContent=t.state==='running'?'进行中':t.state==='paused'?'已暂停':'准备就绪';
    this.timerHint.textContent=t.phase==='focus'?'一次只做一件事':'给注意力一点留白';
    this.target.textContent=t.label||'选一件事，或者直接开始';
    this.ring.style.setProperty('--zd-progress',`${Math.max(0,Math.min(100,(1-ms/t.totalMs)*100))}%`);
    const label=t.state==='running'?'暂停':t.state==='paused'?'继续':t.phase==='focus'?'开始专注':'开始休息';
    this.timerButton.querySelector('span:last-child').textContent=label;
    const iconName=t.state==='running'?'pause':'play';
    if(this.timerIconName!==iconName){this.timerIconName=iconName;setIcon(this.timerButton.querySelector('.zd-icon'),iconName);}
    this.timerButton.disabled=this.plugin.finishing;this.reset.disabled=this.plugin.finishing;
    for(const [phase,b] of Object.entries(this.phaseButtons)){b.classList.toggle('is-active',phase===t.phase);b.disabled=t.state!=='idle'||this.plugin.finishing;}
    this.focusFoot.textContent=`${this.plugin.data.durations.focus} 分钟专注 · ${this.plugin.data.durations.short} 分钟休息`;
    this.timerError.empty();if(this.plugin.timerError){el(this.timerError,'p','zd-error',this.plugin.timerError);button(this.timerError,'重试保存','zd-link',()=>this.act(()=>this.plugin.finishTimer()));}
  }
  destroy(){this.disposed=true;this.gpuUnsub?.();this.bmUnsub?.();this.plugin.desks.delete(this);}
}
class DeskSettings extends PluginSettingTab{
  constructor(app,plugin){super(app,plugin);this.plugin=plugin;}
  display(){this.containerEl.empty();el(this.containerEl,'h2','','知行之间 · 工作台');
    for(const [phase,label] of [['focus','专注时长'],['short','短休息'],['long','长休息']])new Setting(this.containerEl).setName(label).setDesc('分钟，修改后从下一次计时生效').addText(t=>t.setValue(String(this.plugin.data.durations[phase])).onChange(async value=>{const n=Number(value);if(!Number.isInteger(n)||n<1||n>180)return;try{await this.plugin.transact(data=>{data.durations[phase]=n;if(data.timer.state==='idle'&&data.timer.phase===phase)data.timer.remainingMs=data.timer.totalMs=n*60000;});}catch(e){new Notice('未保存设置：'+e.message);}}));
    new Setting(this.containerEl).setName('计时结束提示音').setDesc('专注或休息结束时，独立置顶弹窗同时播放系统提示音').addToggle(t=>t.setValue(this.plugin.data.timerSound!==false).onChange(async value=>{try{await this.plugin.transact(d=>{d.timerSound=value;});}catch(e){new Notice('未保存设置：'+e.message);}}));
    new Setting(this.containerEl).setName('预览计时弹窗').setDesc('不改变当前计时，也不会写入专注记录').addButton(b=>b.setButtonText('预览').onClick(()=>this.plugin.previewTimerAlert()));
    new Setting(this.containerEl).setName('启动时打开工作台').addToggle(t=>t.setValue(this.plugin.data.openOnStartup).onChange(async value=>{try{await this.plugin.transact(d=>{d.openOnStartup=value;});}catch(e){new Notice('未保存设置：'+e.message);}}));
  }
}
module.exports=class ResearchDesk extends Plugin{
  async onload(){
    this.register(require('./theme').install());
    const saved=await this.loadData();this.data=defaults();if(saved){this.data={...this.data,...saved,pinnedProjects:Array.isArray(saved.pinnedProjects)?saved.pinnedProjects:[],durations:{...this.data.durations,...saved.durations},timer:{...this.data.timer,...saved.timer}};}
    this.desks=new Set();this.queue=Promise.resolve();this.finishing=false;this.timerError='';this.nextRetry=0;this.dailyPromise=null;
    this.taskCache=new Map();this.navSeq=0;this.navQueue=Promise.resolve();
    this.timerAlert=new TimerAlert(this);
    this.vaultSearch=createVaultSearch(this);
    this.registerView(VIEW,leaf=>new DeskView(leaf,this));
    require('./navigation')(this);
    this.appendDailySection=appendSection;
    require('./daily')(this);
    require('./papers')(this);
    require('./knowledge')(this);
    require('./hub-views')(this);
    require('./embodied-feed')(this);
    this.registerMarkdownCodeBlockProcessor('zhixing-desk',(_source,container,ctx)=>ctx.addChild(new DeskBlock(container,this)));
    this.addRibbonIcon('sprout','打开个人工作台',()=>this.openDesk());
    this.addCommand({id:'open-desk',name:'打开个人工作台',callback:()=>this.openDesk()});
    this.addCommand({id:'open-workbench-search',name:'工作台全文搜索',callback:()=>this.openWorkbenchSearch()});
    this.addCommand({id:'open-today',name:'打开今日记录',callback:()=>this.openDaily().catch(e=>new Notice(e.message))});
    this.addSettingTab(new DeskSettings(this.app,this));
    const schedule=()=>{window.clearTimeout(this.refreshTimeout);this.refreshTimeout=window.setTimeout(()=>{for(const d of this.desks)d.refresh();},180);};
    this.registerEvent(this.app.metadataCache.on('changed',(file,data,cache)=>{if(!this.eligible(file.path))return;if(typeof data==='string')this.taskCache.set(file.path,{mtime:file.stat?.mtime||0,tasks:this.parseTasks(file,data,cache)});else this.taskCache.delete(file.path);schedule();}));
    this.registerEvent(this.app.vault.on('delete',file=>{if(file?.path)this.taskCache.delete(file.path);schedule();}));
    this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>{if(oldPath)this.taskCache.delete(oldPath);if(file?.path)this.taskCache.delete(file.path);schedule();}));
    this.registerEvent(this.app.vault.on('create',schedule));
    this.registerInterval(window.setInterval(()=>this.checkTimer(),1000));
    this.registerDomEvent(window,'focus',()=>this.checkTimer());
    this.registerDomEvent(document,'visibilitychange',()=>{if(!document.hidden)this.checkTimer();});
    try{const power=require('@electron/remote').powerMonitor;const resume=()=>this.checkTimer();power.on('resume',resume);this.register(()=>power.removeListener('resume',resume));}catch{}
    this.app.workspace.onLayoutReady(()=>{if(this.data.openOnStartup)this.openDesk();if(this.data.pendingTimerAlert)this.timerAlert.show(this.data.pendingTimerAlert,{silent:true});this.checkTimer();});
  }
  onunload(){this.previewAlert?.close();this.timerAlert?.close();window.clearTimeout(this.refreshTimeout);for(const d of [...this.desks])d.destroy();}
  eligible(path){return (path.startsWith('projects/')||path.startsWith('wiki/'))&&path.endsWith('.md')&&!path.includes('/设计预览/')&&!path.endsWith('/设计说明.md')&&!path.includes('/plugin/');}
  parseTasks(file,text,cache){
    const lines=text.split('\n');
    const items=(cache||this.app.metadataCache.getFileCache(file))?.listItems||[];
    return items.filter(i=>[' ','x','X'].includes(i.task)).flatMap(item=>{const raw=lines[item.position.start.line];if(!raw)return[];const match=raw.match(/^\s*[-*+] \[([ xX])\]\s+(.*)/);if(!match)return[];const due=match[2].match(/(?:📅|⏳)\s*(\d{4}-\d{2}-\d{2})/);return [{path:file.path,line:item.position.start.line,raw,done:match[1].toLowerCase()==='x',due:due?.[1]||'',text:safeText(match[2].replace(/(?:📅|⏳|✅)\s*\d{4}-\d{2}-\d{2}/g,'').replace(/(?:^|\s)#(?:today|今日)(?=\s|$)/g,'')).trim(),project:file.path.startsWith(DAILY+'/')?'每日记录':file.path.split('/')[1]}];});
  }
  async getTasks(){
    const files=this.app.vault.getMarkdownFiles().filter(f=>this.eligible(f.path)&&(this.app.metadataCache.getFileCache(f)?.listItems||[]).some(i=>i.task!==undefined));
    const activePaths=new Set(files.map(f=>f.path));
    for(const key of this.taskCache.keys())if(!activePaths.has(key))this.taskCache.delete(key);
    const groups=await Promise.all(files.map(async file=>{
      const mtime=file.stat?.mtime||0,cached=this.taskCache.get(file.path);
      if(cached&&cached.mtime===mtime)return cached.tasks;
      const text=await fastRead(this.app.vault,file,{skipEvicted:true,timeoutMs:2500}).catch(()=>null);
      if(text===null)return cached?.tasks||[];
      const tasks=this.parseTasks(file,text);
      this.taskCache.set(file.path,{mtime,tasks});
      return tasks;
    }));
    return groups.flat().sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||a.path.localeCompare(b.path)||a.line-b.line);
  }
  async toggleTask(task,done){if(!this.eligible(task.path))throw new Error('这个位置不支持修改任务。');const file=this.app.vault.getAbstractFileByPath(task.path);if(!file)throw new Error('源笔记已不存在。');await this.app.vault.process(file,data=>replaceTask(data,task,done));}
  async ensureFolders(path){const parts=path.split('/');let parent='';for(const p of parts){parent=parent?parent+'/'+p:p;if(!this.app.vault.getAbstractFileByPath(parent)){try{await this.app.vault.createFolder(parent);}catch(e){if(!this.app.vault.getAbstractFileByPath(parent))throw e;}}}}
  async ensureDaily(day=today()){
    const path=`${DAILY}/${day}.md`;let file=this.app.vault.getAbstractFileByPath(path);if(file)return file;
    await this.ensureFolders(DAILY);let template=this.app.vault.getAbstractFileByPath('templates/工作台每日记录模板.md');
    const fallback=`---\nstatus: active\ntype: daily\ntags: [daily]\ncreated: ${day}\nupdated: ${day}\nsources: []\n---\n\n# ${day}\n\n## 今日待办\n\n## 工作记录\n\n## 专注记录\n\n## 日终回顾\n`;
    const source=(template?await fastRead(this.app.vault,template,{timeoutMs:2000}).catch(()=>null):null)||fallback;
    const content=source.replaceAll('{{date:YYYY-MM-DD}}',day).replaceAll('{{date}}',day).replaceAll('{{title}}',day);
    try{return await this.app.vault.create(path,content);}catch(e){file=this.app.vault.getAbstractFileByPath(path);if(file)return file;throw e;}
  }
  async addTask(text,due=today()){
    text=String(text).replace(/[\r\n]+/g,' ').trim();if(!text)throw new Error('先写下要完成的事。');if(text.length>500)throw new Error('任务内容请保持在 500 字以内。');if(due&&(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!moment(due,'YYYY-MM-DD',true).isValid()))throw new Error('请选择有效的计划日期。');
    const file=await this.ensureDaily();await this.app.vault.process(file,data=>appendSection(data,'今日待办',`- [ ] ${text}${due?' 📅 '+due:''}`));return file;
  }
  async openDaily(){const file=await this.ensureDaily();await this.openNote(file.path);}
  async openNote(path,line,original=false){
    if(line===undefined&&!original&&this.isDirectory(path))return this.openDirectory(path);
    const file=this.app.vault.getAbstractFileByPath(path)||this.app.metadataCache.getFirstLinkpathDest(path,HOME);
    if(!file){new Notice('没有找到笔记：'+path);return;}
    const leaf=this.app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===file.path)||this.app.workspace.getLeaf('tab');await leaf.openFile(file,{active:true,...(line===undefined?{}:{eState:{line}})});if(line===undefined&&file.extension==='md')await leaf.setViewState({type:'markdown',state:{...leaf.view.getState(),mode:'preview'}});await this.app.workspace.revealLeaf(leaf);this.app.workspace.setActiveLeaf(leaf,{focus:true});this.decorateNotes();
  }
  projectFiles(){
    return discoverProjects(this.app.vault.getMarkdownFiles(),{pinned:this.data?.pinnedProjects||[]});
  }
  async togglePinProject(dir){
    if(!dir)return false;
    let nextPinned=false;
    await this.transact(d=>{
      const list=Array.isArray(d.pinnedProjects)?[...d.pinnedProjects]:[];
      const idx=list.indexOf(dir);
      if(idx>=0){list.splice(idx,1);nextPinned=false;}
      else{list.unshift(dir);nextPinned=true;}
      d.pinnedProjects=list;
    });
    for(const desk of this.desks)desk.renderProjects();
    this.refreshDirectories?.();
    return nextPinned;
  }
  pickProjects(){return this.openDirectory('项目总览');}
  getWorkbenchLeaf(targetType){
    const types=new Set(['zhixing-research-desk','zhixing-navigation','zhixing-daily','zhixing-papers','zhixing-knowledge','zhixing-gpu-monitor','zhixing-bookmarks','zhixing-embodied-feed']);
    const isWb=leaf=>{
      const vt=leaf?.view?.getViewType?.();
      return types.has(vt)||(vt==='markdown'&&leaf?.view?.file?.path==='知识库首页.md');
    };
    const active=this.app.workspace.activeLeaf;
    let primary=isWb(active)?active:null;
    if(!primary){
      for(const t of types){
        const found=this.app.workspace.getLeavesOfType(t)[0];
        if(found){primary=found;break;}
      }
    }
    if(primary){
      for(const t of types){
        for(const l of this.app.workspace.getLeavesOfType(t)){
          if(l!==primary)l.detach();
        }
      }
      return primary;
    }
    return this.app.workspace.getLeaf('tab');
  }
  navigate(type,applyState){
    const seq=++this.navSeq;
    const run=this.navQueue.then(async()=>{
      if(seq!==this.navSeq)return null;
      const leaf=this.getWorkbenchLeaf(type);
      if(leaf.view?.getViewType?.()!==type)await leaf.setViewState({type,active:true});
      if(leaf.isDeferred)await leaf.loadIfDeferred();
      if(seq!==this.navSeq)return leaf;
      if(applyState)await applyState(leaf);
      if(seq!==this.navSeq)return leaf;
      await this.app.workspace.revealLeaf(leaf);
      this.app.workspace.setActiveLeaf(leaf,{focus:true});
      return leaf;
    });
    this.navQueue=run.catch(()=>{});
    return run;
  }
  async openDesk(){
    return this.navigate(VIEW,leaf=>{if(leaf.view?.desk)void leaf.view.desk.refresh();});
  }
  openWorkbenchSearch(initialQuery=''){
    new WorkbenchSearchModal(this,initialQuery).open();
  }
  checkTimer(){for(const d of this.desks)d.updateTimer();if(this.data.timer.state==='running'&&this.remaining()<=0&&!this.finishing&&Date.now()>=this.nextRetry)this.finishTimer().catch(()=>{});}
  previewTimerAlert(){const preview={data:this.data,handleTimerAlert:async()=>{},openDesk:()=>this.openDesk()};this.previewAlert?.close();this.previewAlert=new TimerAlert(preview);this.previewAlert.show({id:'preview',phase:'focus',label:'提醒效果预览 · 不会启动计时',totalMs:this.data.durations.focus*60000,completedAt:Date.now()});}
  async handleTimerAlert(action,id){await this.transact(d=>{const a=d.pendingTimerAlert;if(!a||a.id!==id)return;if(action!=='dismiss'&&d.timer.state!=='idle')throw new Error('已有新的计时，请先处理当前计时。');if(action!=='dismiss'){const phase=action==='extend'?'focus':a.phase==='focus'?'short':'focus';const duration=action==='extend'?300000:d.durations[phase]*60000;d.timer={...d.timer,phase,state:'running',totalMs:duration,remainingMs:duration,endsAt:Date.now()+duration,id:'zd-'+Date.now()+'-'+Math.random().toString(36).slice(2,9),label:a.label};}d.pendingTimerAlert=null;});}
  remaining(){const t=this.data.timer;return t.state==='running'?Math.max(0,t.endsAt-Date.now()):t.remainingMs;}
  transact(fn){const operation=this.queue.then(async()=>{const next=JSON.parse(JSON.stringify(this.data));await fn(next);await withTimeout(this.saveData(next),8000,'保存插件设置');this.data=next;for(const desk of this.desks)desk.updateTimer();});this.queue=operation.catch(()=>{});return operation;}
  async setFocus(label){await this.transact(d=>{if(d.timer.state!=='idle')throw new Error('本次计时已开始，请暂停后完成或重置，再更换任务。');d.timer.label=label;});new Notice('专注内容已设为：'+label);}
  async changePhase(phase){if(!['focus','short','long'].includes(phase))throw new Error('未知计时模式。');await this.transact(d=>{if(d.timer.state!=='idle')throw new Error('请先重置本次计时。');d.timer.phase=phase;d.timer.remainingMs=d.timer.totalMs=d.durations[phase]*60000;d.timer.id=null;});}
  async timerAction(){
    if(this.data.timer.state==='running'&&this.remaining()<=0)return this.finishTimer();
    await this.transact(d=>{d.pendingTimerAlert=null;const t=d.timer;if(t.state==='running'){t.remainingMs=Math.max(0,t.endsAt-Date.now());t.endsAt=null;t.state='paused';}else{t.id=t.id||('zd-'+Date.now()+'-'+Math.random().toString(36).slice(2,9));t.endsAt=Date.now()+t.remainingMs;t.state='running';}});this.timerAlert?.close();
  }
  async resetTimer(){await this.transact(d=>{d.pendingTimerAlert=null;const t=d.timer;t.remainingMs=t.totalMs=d.durations[t.phase]*60000;t.state='idle';t.endsAt=null;t.id=null;});this.timerAlert?.close();this.timerError='';for(const d of this.desks)d.updateTimer();}
  async finishTimer(){
    if(this.finishing||this.data.timer.state!=='running'||this.remaining()>0)return;
    this.finishing=true;for(const d of this.desks)d.updateTimer();
    try{await this.transact(async d=>{const t=d.timer;if(t.state!=='running'||t.endsAt>Date.now())return;
      if(t.phase==='focus'){const day=bjToday(t.endsAt),file=await this.ensureDaily(day);const marker=`<!-- zhixing-session:${t.id} -->`;const label=(t.label||'自由专注').replace(/[\r\n]/g,' ');const line=`- ${bjTimeHm(t.endsAt)} · 专注 ${Math.round(t.totalMs/60000)} 分钟 · ${label} ${marker}`;await this.app.vault.process(file,data=>data.includes(marker)?data:appendSection(data,'专注记录',line));}
      d.pendingTimerAlert={id:t.id,phase:t.phase,label:t.label,totalMs:t.totalMs,completedAt:t.endsAt};
      t.phase=t.phase==='focus'?'short':'focus';t.state='idle';t.remainingMs=t.totalMs=d.durations[t.phase]*60000;t.endsAt=null;t.id=null;
    });this.timerError='';this.nextRetry=0;if(this.data.pendingTimerAlert)this.timerAlert.show(this.data.pendingTimerAlert);}
    catch(e){this.timerError='专注结果尚未保存：'+e.message;this.nextRetry=Date.now()+30000;new Notice(this.timerError);throw e;}
    finally{this.finishing=false;for(const d of this.desks){d.updateTimer();d.refresh();}}
  }
};
module.exports.testing={replaceTask,appendSection};
