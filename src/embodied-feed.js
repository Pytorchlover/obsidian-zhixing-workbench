'use strict';
const {execFile}=require('child_process');
const {ItemView,Notice,MarkdownRenderer,Component,setIcon}=require('obsidian');
const {renderNav}=require('./sidebar-nav');
const {arxivId}=require('./paper-core');

const FEED_VIEW_TYPE='zhixing-embodied-feed';
const CACHE_PATH='projects/个人工作台/具身精选缓存.json';
const fs=require('fs');
const os=require('os');
const path=require('path');
const {createHash}=require('crypto');
const TOPICS=['手部重建算法','肌电与指尖力','手指姿态与手物交互','具身数据与采集'];
const SSH_HOSTS=['5070ti','5070ti-ts'];
const SSH_BASE_ARGS=[
 '-o','BatchMode=yes',
 '-o','ConnectTimeout=3',
 '-o','ServerAliveInterval=5',
 '-o','ServerAliveCountMax=2',
 '-o','ClearAllForwardings=yes',
 '-o','ControlMaster=auto',
 '-o','ControlPersist=180',
 '-o','ControlPath=/tmp/zd-hub-%C'
];

const el=(p,t,cls,text)=>p.createEl(t,{cls,text});

function btn(p,text,cls,fn,ico){
 const b=el(p,'button','zd-btn '+(cls||''));
 b.type='button';
 if(ico){const s=el(b,'span','zd-icon');setIcon(s,ico);}
 if(text)el(b,'span','',text);
 if(fn)b.onclick=async e=>{
  if(b.disabled)return;
  try{await fn(e,b);}catch(err){new Notice(err.message||'操作未完成');}
 };
 return b;
}

function buildSidebar(root,plugin,active){
 const side=el(root,'aside','zd-side');
 const brand=el(side,'div','zd-brand');
 const s=el(brand,'span','zd-icon');setIcon(s,'sprout');
 el(brand,'span','','知行之间');
 const nav=el(side,'nav','zd-nav');
 renderNav(nav,plugin,btn,{active});
 el(side,'p','zd-side-label','研究领域');
 for(const [title,path] of [['VLA 与具身模型','VLA MOC'],['世界模型','世界模型 MOC'],['数据采集','数据采集 MOC'],['机器人工程','机器人工程 MOC'],['Agent 与工具','Agent 学习 MOC']]){
  btn(side,title,'zd-topic',()=>plugin.openDirectory(path),'circle-small');
 }
 require('./theme').slot(side);
 return side;
}

function shellQuote(s){
 return "'"+String(s).replace(/'/g,"'\\''")+"'";
}

function callHubOverSsh(host,method,apiPath,body=null,timeout=15000){
 return new Promise((resolve,reject)=>{
  const url=`http://127.0.0.1:8765${apiPath}`;
  let cmd=`curl -sS --max-time ${Math.max(5,Math.floor(timeout/1000)-2)} -X ${method} ${shellQuote(url)}`;
  if(body!==null){
   cmd+=` -H 'Content-Type: application/json' --data-binary @-`;
  }
  const child=execFile('ssh',[...SSH_BASE_ARGS,host,cmd],{timeout,maxBuffer:8*1024*1024},(err,stdout,stderr)=>{
   if(err){
    reject(new Error((stderr||err.message||'SSH 连接失败').trim().slice(0,160)));
    return;
   }
   try{
    const parsed=JSON.parse(stdout||'{}');
    if(parsed&&parsed.error)reject(new Error(parsed.error));
    else resolve(parsed);
   }catch{
    reject(new Error('5070ti 返回非 JSON 数据'));
   }
  });
  if(body!==null&&child.stdin){
   child.stdin.write(JSON.stringify(body));
   child.stdin.end();
  }
 });
}

function createEmbodiedFeedService(plugin,{sshCall=callHubOverSsh}={}){
 const vault=plugin.app.vault;
 const baseHash=createHash('sha256').update(String(vault?.adapter?.basePath||'default')).digest('hex').slice(0,20);
 const localCacheDir=path.join(os.homedir(),'Library','Application Support','zhixing-research-desk',baseHash);
 const localCacheFile=path.join(localCacheDir,'embodied-feed-cache.json');
 let activeHost=SSH_HOSTS[0];
 let cache={items:[],digests:[],feeds:[],settings:{},updatedAt:'',offline:false,error:''};
 let lastSyncTs=0;
 let inflightSync=null;
 const SYNC_TTL_MS=120000;

 async function request(method,apiPath,body=null,timeout=15000){
  const hosts=[activeHost,...SSH_HOSTS.filter(h=>h!==activeHost)];
  let lastErr;
  for(const h of hosts){
   try{
    const res=await sshCall(h,method,apiPath,body,timeout);
    activeHost=h;
    return res;
   }catch(e){
    lastErr=e;
   }
  }
  throw lastErr||new Error('无法连接到 5070ti 具身精选服务');
 }

 async function loadCache(){
  if(cache.items.length)return cache;
  try{
   if(fs.existsSync(localCacheFile)){
    const parsed=JSON.parse(await fs.promises.readFile(localCacheFile,'utf8'));
    if(parsed&&Array.isArray(parsed.items))cache={...cache,...parsed};
    return cache;
   }
  }catch{}
  try{
   const file=vault.getAbstractFileByPath(CACHE_PATH);
   if(file){
    const parsed=JSON.parse(await vault.cachedRead(file));
    if(parsed&&Array.isArray(parsed.items))cache={...cache,...parsed};
   }
  }catch{}
  return cache;
 }

 async function saveCache(){
  try{
   await fs.promises.mkdir(localCacheDir,{recursive:true,mode:0o700});
   const payload=JSON.stringify({
    updatedAt:cache.updatedAt,
    items:cache.items.slice(0,250),
    digests:cache.digests.slice(0,20),
    feeds:cache.feeds,
    settings:cache.settings
   });
   const tmp=localCacheFile+'.tmp';
   await fs.promises.writeFile(tmp,payload,'utf8');
   await fs.promises.rename(tmp,localCacheFile);
  }catch{}
 }

 async function syncAll({includeFiltered=false,force=false}={}){
  if(!force&&!includeFiltered&&cache.items.length&&Date.now()-lastSyncTs<SYNC_TTL_MS){
   return cache;
  }
  if(inflightSync)return inflightSync;
  inflightSync=(async()=>{
  try{
   const qs=includeFiltered?'include_filtered=1&limit=250':'limit=250';
   const [itemsRes,wechatRes,digestsRes,feedsRes,settingsRes]=await Promise.all([
    request('GET',`/api/research/items?${qs}`),
    request('GET','/api/research/items?source_type=wechat&include_filtered=1&limit=100'),
    request('GET','/api/research/digests'),
    request('GET','/api/wechat/feeds'),
    request('GET','/api/research/settings')
   ]);
   const merged=new Map();
   for(const it of (itemsRes.items||[]))merged.set(it.id,it);
   for(const it of (wechatRes.items||[])){
    if(!merged.has(it.id))merged.set(it.id,it);
   }
   cache={
    items:[...merged.values()],
    digests:digestsRes.digests||[],
    feeds:feedsRes.feeds||[],
    settings:settingsRes.settings||{},
    updatedAt:new Date().toLocaleString('zh-CN',{hour12:false}),
    offline:false,
    error:''
   };
   lastSyncTs=Date.now();
   await saveCache();
   return cache;
  }catch(e){
   await loadCache();
   cache.offline=true;
   cache.error=e.message||'连接 5070ti 失败';
   return cache;
  }finally{
   inflightSync=null;
  }
  })();
  return inflightSync;
 }

 async function toggleItem(id,field){
  const res=await request('POST',`/api/research/items/${id}/toggle`,{field});
  if(res.item){
   const idx=cache.items.findIndex(x=>x.id===id);
   if(idx>=0)cache.items[idx]=res.item;
   await saveCache();
  }
  return res.item;
 }

 async function collectNow(){
  const res=await request('POST','/api/research/collect',{},180000);
  await syncAll({force:true});
  return res;
 }

 async function generateDigest(){
  const res=await request('POST','/api/research/digests/generate',{},180000);
  await syncAll({force:true});
  return res;
 }

 async function addWechatFeed(name,feedUrl){
  const res=await request('POST','/api/wechat/feeds',{name,feed_url:feedUrl});
  await syncAll({force:true});
  return res;
 }

 async function deleteWechatFeed(id){
  await request('DELETE',`/api/wechat/feeds/${id}`);
  await syncAll({force:true});
 }

 return{
  TOPICS,
  getCache:()=>cache,
  loadCache,
  syncAll,
  toggleItem,
  collectNow,
  generateDigest,
  addWechatFeed,
  deleteWechatFeed,
  getActiveHost:()=>activeHost
 };
}

class EmbodiedFeedView extends ItemView{
 constructor(leaf,plugin){
  super(leaf);
  this.plugin=plugin;
  this.subTab='featured'; // featured | wechat | digests | feeds
  this.topic='all';
  this.onlyStarred=false;
  this.includeFiltered=false;
  this.query='';
  this.selectedDigestId=null;
  this.busyAction='';
  this.serial=0;
  this.mdComp=null;
 }
 getViewType(){return FEED_VIEW_TYPE;}
 getDisplayText(){return '具身精选与公众号';}
 getIcon(){return 'rss';}
 async onOpen(){
  this.closed=false;
  this.contentEl.empty();
  this.contentEl.addClass('zd-view');
  this.renderShell();
  this.drawContent();
  void (async()=>{
   await this.plugin.embodiedFeed.loadCache();
   if(this.closed)return;
   this.drawContent();
   void this.refreshFromServer();
  })();
 }
 async onClose(){
  this.closed=true;
  this.serial++;
  this.mdComp?.unload();
  this.mdComp=null;
  this.contentEl.removeClass('zd-view');
 }
 async refreshFromServer(force=false){
  const req=++this.serial;
  if(force)this.setStatus('正在同步 5070ti 具身精选与公众号…');
  const data=await this.plugin.embodiedFeed.syncAll({includeFiltered:this.includeFiltered,force});
  if(this.closed||req!==this.serial)return;
  this.setStatus(data.offline?`离线缓存模式（${data.error}）`:`已同步 5070ti (${this.plugin.embodiedFeed.getActiveHost()}) · ${data.updatedAt}`);
  this.drawContent();
 }
 setStatus(text){
  if(this.statusPill)this.statusPill.textContent=text;
 }
 renderShell(){
  this.contentEl.empty();
  this.root=el(this.contentEl,'div','zd zd-feed-view');
  buildSidebar(this.root,this.plugin,'feed');
  this.main=el(this.root,'main','zd-main');
  const top=el(this.main,'div','zd-top');
  const crumb=el(top,'nav','zd-crumb');
  btn(crumb,'工作台','zd-link',()=>this.plugin.openDesk(),'house');
  el(crumb,'span','','/');
  el(crumb,'span','','具身精选与公众号');
  this.statusPill=el(top,'div','zd-gpu-status-pill','加载缓存中…');

  const head=el(this.main,'header','zd-heading');
  const intro=el(head,'div');
  el(intro,'h1','','具身精选与公众号');
  el(intro,'p','zd-date','同步 5070ti 24h 自动抓取的四大专题论文、微信公众号（zlzchat）与每周五技术对比周报（0–100 分）。');
  const actions=el(head,'div','zd-gpu-head-actions');
  this.syncBtn=btn(actions,'刷新数据','zd-secondary',()=>this.refreshFromServer(true),'refresh-cw');
  this.collectBtn=btn(actions,'立即抓取今日','zd-primary',async()=>{
   if(this.busyAction)return;
   this.busyAction='collect';
   this.collectBtn.disabled=true;
   this.setStatus('正在触发 5070ti 抓取 arXiv + 公众号 + AI 打分（约 20–60 秒）…');
   try{
    const r=await this.plugin.embodiedFeed.collectNow();
    new Notice(`抓取完成，新增 ${r.added??0} 篇条目`);
    this.setStatus(`抓取完成 · ${this.plugin.embodiedFeed.getCache().updatedAt}`);
    this.drawContent();
   }catch(e){
    new Notice('抓取失败：'+e.message);
    this.setStatus('抓取失败：'+e.message);
   }finally{
    this.busyAction='';
    if(this.collectBtn?.isConnected)this.collectBtn.disabled=false;
   }
  },'sparkles');

  this.subTabsWrap=el(this.main,'div','zd-library-tabs zd-feed-subtabs');
  this.subTabBtns={};
  for(const [id,label,ico] of [
   ['featured','每日精选 (arXiv + 全源)','flame'],
   ['wechat','微信公众号动态','message-square'],
   ['digests','每周五技术周报','file-text'],
   ['feeds','公众号订阅管理','sliders-horizontal']
  ]){
   const b=btn(this.subTabsWrap,label,this.subTab===id?'is-active':'',()=>{
    this.subTab=id;
    this.updateSubTabStyles();
    this.drawContent();
   },ico);
   this.subTabBtns[id]=b;
  }

  this.body=el(this.main,'div','zd-feed-body');
 }
 updateSubTabStyles(){
  for(const [id,b] of Object.entries(this.subTabBtns)){
   b.classList.toggle('is-active',this.subTab===id);
  }
 }
 drawContent(){
  if(!this.body?.isConnected)return;
  this.updateSubTabStyles();
  this.body.empty();
  const data=this.plugin.embodiedFeed.getCache();
  if(this.subTab==='featured')this.renderItemsList(data.items,'featured');
  else if(this.subTab==='wechat')this.renderItemsList(data.items,'wechat');
  else if(this.subTab==='digests')this.renderDigests(data.digests);
  else this.renderFeedsManager(data.feeds);
 }
 renderItemsList(allItems,mode){
  const isWechat=mode==='wechat';
  const base=allItems.filter(it=>isWechat?it.source_type==='wechat':(it.source_type!=='obsidian'&&(this.includeFiltered||Number(it.kept)===1)));
  const getDay=it=>(it.published_at||it.collected_at||'').slice(0,10)||'未知日期';
  const getTimeLabel=it=>{
   const raw=it.published_at||it.collected_at||'';
   const m=raw.match(/T(\d{2}:\d{2})/);
   return m?m[1]:raw.slice(5,10)||'--:--';
  };

  const tools=el(this.body,'div','zd-directory-tools');
  const searchLab=el(tools,'label','zd-library-search');
  const ico=el(searchLab,'span','zd-icon');setIcon(ico,'search');
  const search=el(searchLab,'input');
  search.type='search';
  search.placeholder=isWechat?'搜索公众号名称、文章标题或摘要…':'搜索论文标题、中文简介、来源或关键词…';
  search.value=this.query;

  const days=[...new Set(base.map(getDay))].sort((a,b)=>b.localeCompare(a));
  if(!this.selectedDay||(!['all',...days].includes(this.selectedDay))){
   this.selectedDay=days[0]||'all';
  }
  const daySelect=el(tools,'select','zd-sort');
  daySelect.setAttribute('aria-label','按日期查看');
  const allOpt=el(daySelect,'option','',`全部日期 (${base.length})`);
  allOpt.value='all';
  for(const d of days){
   const cnt=base.filter(x=>getDay(x)===d).length;
   const opt=el(daySelect,'option','',`${d} (${cnt} 篇)`);
   opt.value=d;
  }
  daySelect.value=this.selectedDay;
  daySelect.onchange=()=>{this.selectedDay=daySelect.value;draw();};

  const limitSelect=el(tools,'select','zd-sort');
  limitSelect.setAttribute('aria-label','每日展示上限');
  for(const [val,lbl] of [[10,'每天 10 篇'],[20,'每天 20 篇'],[50,'全部显示']]){
   const opt=el(limitSelect,'option','',lbl);
   opt.value=String(val);
  }
  if(!this.dailyLimit)this.dailyLimit=10;
  limitSelect.value=String(this.dailyLimit);
  limitSelect.onchange=()=>{this.dailyLimit=Number(limitSelect.value);draw();};

  btn(tools,this.onlyStarred?'仅看收藏 ✓':'收藏',this.onlyStarred?'zd-primary':'zd-secondary',()=>{
   this.onlyStarred=!this.onlyStarred;
   this.drawContent();
  },'star');
  btn(tools,this.includeFiltered?'含低分 ✓':'高分精选',this.includeFiltered?'zd-primary':'zd-secondary',async()=>{
   this.includeFiltered=!this.includeFiltered;
   await this.refreshFromServer(true);
  },'filter');

  const filterBar=el(this.body,'div','zd-filters zd-feed-filters');
  if(isWechat){
   const sources=['all',...new Set(base.map(x=>x.source_name).filter(Boolean))];
   for(const src of sources){
    const cnt=src==='all'?base.length:base.filter(x=>x.source_name===src).length;
    btn(filterBar,`${src==='all'?'全部公众号':src} · ${cnt}`,this.topic===src?'is-active':'',()=>{
     this.topic=src;
     this.drawContent();
    });
   }
  }else{
   for(const t of ['all',...TOPICS]){
    const cnt=t==='all'?base.length:base.filter(x=>x.topic===t).length;
    btn(filterBar,`${t==='all'?'全部专题':t} · ${cnt}`,this.topic===t?'is-active':'',()=>{
     this.topic=t;
     this.drawContent();
    });
   }
  }

  const listWrap=el(this.body,'div','zd-feed-timeline-wrap');
  const draw=()=>{
   listWrap.empty();
   const q=this.query.trim().toLowerCase();
   const matched=base.filter(it=>{
    if(this.onlyStarred&&!it.starred)return false;
    if(this.selectedDay!=='all'&&getDay(it)!==this.selectedDay)return false;
    if(this.topic!=='all'){
     if(isWechat){if(it.source_name!==this.topic)return false;}
     else{if(it.topic!==this.topic)return false;}
    }
    if(q){
     const hay=[it.title,it.original_title,it.summary_zh,it.summary,it.reason,it.source_name,it.topic].join(' ').toLowerCase();
     if(!hay.includes(q))return false;
    }
    return true;
   });

   // Group by day and cap per-day items to dailyLimit (sorted by score desc, then time desc)
   const grouped=new Map();
   for(const it of matched){
    const day=getDay(it);
    if(!grouped.has(day))grouped.set(day,[]);
    grouped.get(day).push(it);
   }
   const sortedDays=[...grouped.keys()].sort((a,b)=>b.localeCompare(a));
   let shownCount=0;
   for(const d of sortedDays){
    const arr=grouped.get(d).sort((a,b)=>(Number(b.score||0)-Number(a.score||0))||(b.published_at||'').localeCompare(a.published_at||''));
    grouped.set(d,arr.slice(0,this.dailyLimit));
    shownCount+=grouped.get(d).length;
   }

   el(listWrap,'p','zd-directory-count',`展示 ${shownCount} / ${matched.length} 条${isWechat?'公众号文章':'具身精选'} · 每日上限 ${this.dailyLimit} 篇 · 85+ 必读 / 65+ 收录`);
   if(!shownCount){
    const empty=el(listWrap,'div','zd-panel zd-empty');
    el(empty,'strong','','当前筛选下暂无内容');
    el(empty,'p','',isWechat?'可以切换日期或公众号筛选，或点击右上角「立即抓取今日」同步最新文章。':'试试切换日期/专题、清除搜索，或切换「全部日期」。');
    if(this.topic!=='all'||this.onlyStarred||this.query||this.selectedDay!=='all'){
     btn(empty,'重置筛选','zd-secondary',()=>{this.topic='all';this.onlyStarred=false;this.query='';this.selectedDay='all';this.drawContent();});
    }
    return;
   }

   for(const day of sortedDays){
    const dayItems=grouped.get(day);
    if(!dayItems.length)continue;
    if(this.selectedDay==='all'){
     el(listWrap,'div','zd-tl-day-header',`${day} · 精选 ${dayItems.length} 篇`);
    }
    const timeline=el(listWrap,'div','zd-tl-list');
    for(const item of dayItems){
     const row=el(timeline,'div','zd-tl-row');
     const timeCol=el(row,'div','zd-tl-time',getTimeLabel(item));
     const axisCol=el(row,'div','zd-tl-axis');
     const scoreVal=Number(item.score||0);
     const dot=el(axisCol,'span','zd-tl-dot'+(scoreVal>=85?' is-high':scoreVal>=65?' is-mid':''));

     const card=el(row,'article','zd-tl-card'+(item.is_read?' is-read':''));
     const topRow=el(card,'div','zd-tl-card-head');
     const sourceGroup=el(topRow,'div','zd-tl-source-group');
     el(sourceGroup,'span','zd-tl-source-name',item.source_name||item.source_type);
     if(item.topic)el(sourceGroup,'span','zd-tl-pill-featured',`• ${item.topic}`);
     if(scoreVal>=85)el(sourceGroup,'span','zd-tl-pill-must','• 精选');
     if(item.is_open_source)el(sourceGroup,'span','zd-tl-pill-oss','开源');

     const rightGroup=el(topRow,'div','zd-tl-score-group');
     const scorePill=el(rightGroup,'span','zd-tl-score-pill'+(scoreVal>=85?' is-high':scoreVal>=65?' is-mid':''));
     el(scorePill,'span','zd-tl-score-lbl','AI 评分');
     el(scorePill,'span','zd-tl-score-sep','|');
     el(scorePill,'strong','zd-tl-score-num',String(scoreVal));
     const starBtn=btn(rightGroup,'','zd-tl-bookmark-btn'+(item.starred?' is-starred':''),async()=>{
      await this.plugin.embodiedFeed.toggleItem(item.id,'starred');
      draw();
     },'bookmark');
     starBtn.title=item.starred?'取消收藏':'收藏';

     const aid=arxivId(item.url||'');
     const readUrl=aid?`https://www.alphaxiv.org/abs/${aid}`:(item.url||'');

     const titleLink=el(card,'a','zd-tl-title',item.title||item.original_title);
     titleLink.href=readUrl;
     titleLink.target='_blank';
     titleLink.rel='noopener noreferrer';

     const summaryText=item.summary_zh||item.summary||'';
     if(summaryText)el(card,'p','zd-tl-summary',summaryText);

     const foot=el(card,'div','zd-tl-foot');
     if(item.reason){
      el(foot,'div','zd-tl-reason',`推荐理由：${item.reason}`);
     }
     const actRow=el(foot,'div','zd-tl-actions');
     btn(actRow,aid?'alphaXiv':'原文','zd-link',()=>window.open(readUrl,'_blank','noopener,noreferrer'),'external-link');
     if(item.github_url){
      btn(actRow,'GitHub','zd-link',()=>window.open(item.github_url,'_blank','noopener,noreferrer'),'code-2');
     }
     if(aid&&this.plugin.paperServices){
      btn(actRow,'导入论文库','zd-link zd-tl-import',async(_,b)=>{
       b.disabled=true;
       try{
        const rec=await this.plugin.paperServices.importArxiv(aid,t=>{b.querySelector('span:last-child').textContent=t;});
        new Notice('已导入论文库，即将打开精读页');
        await this.plugin.openPapers(rec.id);
       }finally{
        if(b.isConnected){b.disabled=false;b.querySelector('span:last-child').textContent='导入论文库';}
       }
      },'graduation-cap');
     }
    }
   }
  };
  search.oninput=()=>{this.query=search.value;draw();};
  draw();
 }
 renderDigests(digests){
  const bar=el(this.body,'div','zd-panel zd-feed-digest-bar');
  el(bar,'span','zd-muted','5070ti 每周五 09:30 自动汇总当周高分论文与公众号动态，生成中文技术对比周报。');
  btn(bar,'立即生成本周周报','zd-primary',async(_,b)=>{
   b.disabled=true;
   this.setStatus('正在让 5070ti 生成本周技术对比周报…');
   try{
    await this.plugin.embodiedFeed.generateDigest();
    new Notice('技术周报已生成');
    this.drawContent();
   }catch(e){
    new Notice('生成失败：'+e.message);
   }finally{
    if(b.isConnected)b.disabled=false;
   }
  },'sparkles');

  if(!digests.length){
   const empty=el(this.body,'div','zd-panel zd-empty');
   el(empty,'strong','','暂无每周技术对比周报');
   el(empty,'p','','点击上方按钮可立即基于本周精选生成一期周报。');
   return;
  }

  const pills=el(this.body,'div','zd-filters zd-feed-filters');
  const active=digests.find(d=>d.id===this.selectedDigestId)||digests[0];
  this.selectedDigestId=active.id;
  for(const d of digests){
   btn(pills,`${d.week_key} · ${d.item_count} 篇`,d.id===active.id?'is-active':'',()=>{
    this.selectedDigestId=d.id;
    this.drawContent();
   });
  }

  const paper=el(this.body,'article','zd-panel zd-feed-digest-paper');
  el(paper,'h2','',active.title||`${active.week_key} 技术对比周报`);
  el(paper,'p','zd-muted',`覆盖周期：${active.period_start} ~ ${active.period_end} · 收录 ${active.item_count} 篇 · 模型：${active.model_used||'LLM'}`);
  const mdHost=el(paper,'div','zd-feed-digest-md markdown-rendered');
  this.mdComp?.unload();
  this.mdComp=new Component();
  this.mdComp.load();
  void MarkdownRenderer.render(this.app,active.content_md||'',mdHost,'',this.mdComp);
 }
 renderFeedsManager(feeds){
  const banner=el(this.body,'div','zd-panel zd-feed-digest-bar');
  el(banner,'span','zd-muted','微信公众号订阅源由 5070ti 上的 zlzchat-v2 驱动，此处增删会直接同步到 5070ti 定时采集任务。');
  btn(banner,'打开 zlzchat 扫码管理台','zd-secondary',()=>{const url=this.plugin.recommendations?.config?.()?.wechatBaseUrl||this.plugin.data?.recommendations?.wechatBaseUrl||'http://127.0.0.1:10082';window.open(url,'_blank','noopener,noreferrer');},'external-link');

  const formCard=el(this.body,'section','zd-panel zd-feed-add-box');
  el(formCard,'h2','','添加公众号订阅源');
  const form=el(formCard,'form','zd-recommend-form');
  const nameLab=el(form,'label','zd-recommend-field','公众号名称 *');
  const nameInput=el(nameLab,'input');nameInput.placeholder='如：具身智能之心';nameInput.required=true;
  const urlLab=el(form,'label','zd-recommend-field','Feed ID 或 Atom URL *');
  const urlInput=el(urlLab,'input');urlInput.placeholder='如：MP_WXS_... 或 http://127.0.0.1:10082/api/open/feedAtom/...';urlInput.required=true;
  const submit=el(form,'button','zd-btn zd-primary','添加到 5070ti');submit.type='submit';
  form.onsubmit=async e=>{
   e.preventDefault();
   submit.disabled=true;
   try{
    await this.plugin.embodiedFeed.addWechatFeed(nameInput.value.trim(),urlInput.value.trim());
    nameInput.value='';urlInput.value='';
    new Notice('已添加公众号订阅源');
    this.drawContent();
   }catch(ex){
    new Notice('添加失败：'+ex.message);
   }finally{
    if(submit.isConnected)submit.disabled=false;
   }
  };

  const list=el(this.body,'div','zd-feed-list');
  el(list,'h2','zd-bookmarks-section-title',`已订阅微信公众号 (${feeds.length})`);
  for(const f of feeds){
   const row=el(list,'div','zd-panel zd-gpu-other-row');
   const left=el(row,'div');
   el(left,'strong','',f.name);
   el(left,'p','zd-muted',f.feed_url||f.feed_id||'');
   el(row,'span','zd-muted',f.last_synced_at?`上次同步: ${f.last_synced_at.slice(0,16).replace('T',' ')}`:'尚未同步');
   if(f.last_error)el(row,'span','zd-error',f.last_error);
   btn(row,'删除','zd-link',async()=>{
    await this.plugin.embodiedFeed.deleteWechatFeed(f.id);
    new Notice(`已移除订阅：${f.name}`);
    this.drawContent();
   },'trash-2');
  }
 }
}

module.exports=function installEmbodiedFeed(plugin){
 const app=plugin.app;
 plugin.embodiedFeed=createEmbodiedFeedService(plugin);
 plugin.registerView(FEED_VIEW_TYPE,leaf=>new EmbodiedFeedView(leaf,plugin));
 plugin.openEmbodiedFeed=async(subTab='featured')=>{
  if(plugin.navigate){
   return plugin.navigate(FEED_VIEW_TYPE,leaf=>{
    if(subTab&&leaf.view){leaf.view.subTab=subTab;leaf.view.drawContent?.();}
   });
  }
  let leaf=plugin.getWorkbenchLeaf?plugin.getWorkbenchLeaf(FEED_VIEW_TYPE):(app.workspace.getLeavesOfType(FEED_VIEW_TYPE)[0]||app.workspace.getLeaf('tab'));
  if(leaf.view?.getViewType?.()!==FEED_VIEW_TYPE)await leaf.setViewState({type:FEED_VIEW_TYPE,active:true});
  if(leaf.isDeferred)await leaf.loadIfDeferred();
  if(subTab&&leaf.view){leaf.view.subTab=subTab;leaf.view.drawContent?.();}
  await app.workspace.revealLeaf(leaf);
  app.workspace.setActiveLeaf(leaf,{focus:true});
  return leaf;
 };
 plugin.addCommand({id:'open-embodied-feed',name:'打开具身精选与公众号',callback:()=>plugin.openEmbodiedFeed('featured')});
 plugin.addCommand({id:'open-wechat-feed',name:'打开微信公众号动态',callback:()=>plugin.openEmbodiedFeed('wechat')});
};
module.exports.testing={createEmbodiedFeedService,shellQuote,TOPICS};
