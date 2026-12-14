'use strict';
const {bjToday}=require('./beijing-time');
const {renderNav}=require('./sidebar-nav');
const {ItemView,Modal,Notice,Setting,setIcon,moment,loadPdfJs,requestUrl,Menu}=require('obsidian');
const c=require('./paper-core');
const {mountPaperChat}=require('./paper-chat');
const {mountChatResize}=require('./paper-chat-resize');
const serviceFactory=require('./paper-service');
const continuousPdf=require('./paper-reader');
const {summaryExport}=require('./paper-figures');
const mountArxiv=require('./arxiv-view');
const {CATEGORIES}=require('./paper-categories');
const mountRecommendations=require('./recommendations-view');
const {PRESETS,VERSION_LABELS,buildAgentPrompt,buildClaudianChatPrompt,sendToClaudian,copyTextToClipboard}=require('./paper-agent-bridge');
const {createClaudianPdfChip}=require('./claudian-pdf-chip');
const {normalizeSessionStore,recordPaperState,forgetPaper,resolveOpenTarget}=require('./paper-session');
const TYPE='zhixing-papers';
const el=(p,t,cls,text)=>p.createEl(t,{cls,text});
function btn(p,text,cls,fn,ico){const b=el(p,'button','zd-btn '+(cls||''));b.type='button';if(ico){const s=el(b,'span','zd-icon');setIcon(s,ico);}el(b,'span','',text);b.onclick=async()=>{if(b.disabled)return;try{await fn();}catch(e){new Notice(e.message||'操作未完成');}};return b;}
function side(root,plugin,active,actions={}){const aside=el(root,'aside','zd-side');const brand=el(aside,'div','zd-brand');const s=el(brand,'span','zd-icon');setIcon(s,'sprout');el(brand,'span','','知行之间');const nav=el(aside,'nav','zd-nav');renderNav(nav,plugin,btn,{active,actions});el(aside,'p','zd-side-label','研究领域');for(const [title,path]of [['VLA 与具身模型','VLA MOC'],['世界模型','世界模型 MOC'],['数据采集','数据采集 MOC'],['机器人工程','机器人工程 MOC'],['Agent 与工具','Agent 学习 MOC']])btn(aside,title,'zd-topic',()=>plugin.openDirectory(path),'circle-small');require('./theme').slot(aside);}
module.exports=function installPapers(plugin){
 const app=plugin.app,svc=serviceFactory(plugin);plugin.paperServices=svc;
 const claudianPdfChip=createClaudianPdfChip(plugin);plugin.claudianPdfChip=claudianPdfChip;
 let paperSession=normalizeSessionStore(plugin.data?.paperSession);
 let persistTimer=null;
 const flushSession=()=>{
  window.clearTimeout(persistTimer);persistTimer=null;
  const snapshot=paperSession;
  void plugin.transact?.(d=>{d.paperSession=snapshot;}).catch(()=>{});
 };
 const schedulePersist=(immediate=false)=>{
  if(immediate){flushSession();return;}
  window.clearTimeout(persistTimer);
  persistTimer=window.setTimeout(flushSession,500);
 };
 plugin.getPaperSession=()=>paperSession;
 plugin.register?.(()=>{window.clearTimeout(persistTimer);persistTimer=null;});
 plugin.recommendationImages=require('./recommendation-images').createImageService(plugin,{request:requestUrl,loadPdfJs});
 plugin.recommendations=require('./recommendations').createRecommendations(plugin,svc);
 plugin.registerInterval(window.setInterval(()=>plugin.recommendations.tick().catch(()=>{}),60000));
 app.workspace.onLayoutReady(()=>{plugin.recommendations.tick().catch(()=>{});});
 class ImportModal extends Modal{
  onOpen(){this.modalEl.addClass('zd-daily-modal');el(this.contentEl,'h2','','加入论文库');el(this.contentEl,'p','zd-paper-modal-copy','导入 PDF，或粘贴 arXiv / alphaXiv 论文链接。原文保存在本地，AI 操作时才发送提取文字。');this.input=el(this.contentEl,'input','zd-paper-url');this.input.type='text';this.input.placeholder='https://arxiv.org/abs/… 或论文编号';this.input.setAttribute('aria-label','论文链接或 arXiv 编号');this.status=el(this.contentEl,'p','zd-paper-modal-status');this.status.setAttribute('role','status');
   const action=async fn=>{if(this.busy)return;this.busy=true;this.buttons.forEach(b=>b.disabled=true);try{const paper=await fn(text=>this.status.textContent=text);await plugin.openPapers(paper.id);this.close();}catch(e){this.status.textContent=e.message;}finally{this.busy=false;this.buttons.forEach(b=>b.disabled=false);}};
   this.buttons=[];new Setting(this.contentEl).addButton(b=>{this.buttons.push(b.buttonEl);b.setButtonText('从链接导入').setCta().onClick(()=>action(progress=>svc.importArxiv(this.input.value,progress)));}).addButton(b=>{this.buttons.push(b.buttonEl);b.setButtonText('选择本地 PDF').onClick(()=>{const f=document.createElement('input');f.type='file';f.accept='.pdf,application/pdf';f.onchange=()=>{const file=f.files?.[0];if(file)action(async progress=>svc.importPdf(await file.arrayBuffer(),{filename:file.name},progress));};f.click();});});
  }
  onClose(){this.contentEl.empty();}
 }
 plugin.openPaperImport=()=>{const modal=new ImportModal(app);modal.open();return modal;};
 class PaperView extends ItemView{
  constructor(leaf){super(leaf);this.id=null;this.tab='summary';this.mode='pdf';this.page=1;this.pageFraction=0;this.pdfZoom=1;this.pdfTool='select';this.summaryScrollTop=0;this.filter=paperSession.libraryFilter||'all';this.categoryFilter=paperSession.libraryCategory||'*';this.query=paperSession.libraryQuery||'';this.serial=0;this.busy=false;this.cancelled=false;this.question='';this.statusText='';this.libraryMode='local';this.discoveryState={};this.mainScrollCleanup=null;}
  getViewType(){return TYPE;}getDisplayText(){return this.paper?this.paper.summary?.titleZh||this.paper.title:'论文库';}getIcon(){return 'graduation-cap';}getState(){return{libraryMode:this.libraryMode,id:this.id,tab:this.tab,mode:this.mode,page:this.page,pageFraction:this.pageFraction,pdfZoom:this.pdfZoom,pdfTool:this.pdfTool,summaryScrollTop:this.summaryScrollTop};}
  captureLivePosition(){
   if(this.id&&this.tab==='paper'&&this.pdfReader?.isReady?.()&&this.pdfReader?.getPosition){
    const pos=this.pdfReader.getPosition();
    if(pos){this.page=pos.page;this.pageFraction=pos.fraction;}
   }else if(this.id&&this.tab==='summary'&&this.main?.isConnected){
    this.summaryScrollTop=Math.max(0,Math.round(this.main.scrollTop));
   }
  }
  saveReadingState(immediate=false){
   this.captureLivePosition();
   paperSession=recordPaperState(paperSession,{
    id:this.id,
    libraryMode:this.libraryMode,
    libraryFilter:this.filter,
    libraryCategory:this.categoryFilter,
    libraryQuery:this.query,
    tab:this.tab,
    mode:this.mode,
    page:this.page,
    pageFraction:this.pageFraction,
    pdfZoom:this.pdfZoom,
    pdfTool:this.pdfTool,
    summaryScrollTop:this.summaryScrollTop
   });
   schedulePersist(immediate);
  }
  async onOpen(){this.closed=false;this.contentEl.addClass('zd-view');this.pendingInit=true;queueMicrotask(()=>{if(!this.closed&&this.pendingInit){this.pendingInit=false;if(!this.id&&paperSession.activePaperId){const {state}=resolveOpenTarget(paperSession,undefined,{});void this.setState(state);}else void this.render();}});}
  async onClose(){this.saveReadingState(true);this.mainScrollCleanup?.();this.mainScrollCleanup=null;this.chatResize?.dispose();this.chatResize=null;this.closed=true;this.pendingInit=false;this.arxivUI?.dispose();this.arxivUI=null;this.chatUI?.dispose();this.chatUI=null;this.cancelled=true;this.chatAbort?.abort();this.serial++;this.disposeReader?.();this.contentEl.removeClass('zd-view');}
  async setState(state={}){
   this.pendingInit=false;
   if(this.busy&&state.id!==this.id)return;
   if(state.id&&!c.ID.test(state.id))return;
   const nextId=state.id||null;
   const nextLibraryMode=['local','arxiv','recommend'].includes(state.libraryMode)?state.libraryMode:this.libraryMode;
   const nextTab=['summary','paper'].includes(state.tab)?state.tab:'summary';
   const nextMode=['pdf','bilingual','zh'].includes(state.mode)?state.mode:'pdf';
   const nextPage=Number.isInteger(state.page)?Math.max(1,state.page):1;
   const nextFraction=Number.isFinite(Number(state.pageFraction))?Math.max(0,Math.min(0.98,Number(state.pageFraction))):0;
   const nextZoom=Number.isFinite(Number(state.pdfZoom))?Math.max(0.5,Math.min(2,Number(state.pdfZoom))):1;
   const nextTool=['select','hand'].includes(state.pdfTool)?state.pdfTool:'select';
   const nextSummaryScroll=Number.isFinite(Number(state.summaryScrollTop))?Math.max(0,Math.round(Number(state.summaryScrollTop))):0;
   if(typeof state.libraryFilter==='string')this.filter=state.libraryFilter;
   if(typeof state.libraryCategory==='string')this.categoryFilter=state.libraryCategory;
   if(typeof state.libraryQuery==='string')this.query=state.libraryQuery;
   // Skip destructive re-render if this view is already mounted on the exact same reading state
   if(this.root&&!this.closed&&this.id===nextId&&this.libraryMode===nextLibraryMode&&(!nextId||(this.paper?.id===nextId&&this.tab===nextTab&&this.mode===nextMode&&this.page===nextPage&&this.pdfZoom===nextZoom&&this.pdfTool===nextTool))){
    return;
   }
   if(this.id&&this.id!==nextId){this.saveReadingState(true);this.statusText='';this.selection=null;}
   this.id=nextId;this.libraryMode=nextLibraryMode;this.tab=nextTab;this.mode=nextMode;this.page=nextPage;this.pageFraction=nextFraction;this.pdfZoom=nextZoom;this.pdfTool=nextTool;this.summaryScrollTop=nextSummaryScroll;
   if(this.id)this.saveReadingState(false);
   void this.render();
  }
  async run(label,fn){if(this.busy)return;this.busy=true;this.cancelled=false;this.statusText=label;this.statusNode&&(this.statusNode.textContent=label);this.setControls();const id=this.id;try{await fn();if(!this.closed&&this.id===id){this.statusText='';await this.render();}}catch(e){this.statusText=e.message;if(!this.closed){this.statusNode&&(this.statusNode.textContent=e.message);new Notice(e.message);}}finally{this.busy=false;this.setControls();}}
  setControls(){if(!this.root)return;this.root.querySelectorAll('[data-paper-action]').forEach(e=>e.disabled=this.busy);if(this.stop)this.stop.hidden=!this.busy;const state=this.root.querySelector('.zd-paper-chat-status');if(state){state.textContent=this.busy?(this.chatStreaming?'正在生成回答…':'正在处理…'):this.statusText||'';state.setAttribute('role',this.statusText&&!this.busy?'alert':'status');}const send=this.root.querySelector('.zd-paper-send span:last-child');if(send)send.textContent=this.busy?'回答中…':'发送';}
  action(p,text,cls,fn,ico){const b=btn(p,text,cls,fn,ico);b.dataset.paperAction='';return b;}
  async render(){this.mainScrollCleanup?.();this.mainScrollCleanup=null;this.chatResize?.dispose();this.chatResize=null;const serial=++this.serial;this.arxivUI?.dispose();this.arxivUI=null;this.disposeReader?.();try{await this.chatUI?.flush();}catch(e){new Notice('对话草稿未保存：'+e.message);}let paper=null;try{if(this.id)paper=await svc.load(this.id);}catch(e){new Notice(e.message);paperSession=forgetPaper(paperSession,this.id);schedulePersist(true);this.id=null;}if(this.closed||serial!==this.serial)return;this.chatUI?.dispose();this.chatUI=null;this.renderSelection=null;this.paper=paper;this.contentEl.empty();this.root=el(this.contentEl,'div','zd zd-papers');side(this.root,plugin,!this.id&&this.libraryMode==='recommend'?'recommend':'papers',paper?{papers:()=>plugin.openPapers(null,{forceLibrary:true,clearActive:true})}:{});this.main=el(this.root,'main','zd-main zd-paper-main');const top=el(this.main,'div','zd-top');const crumb=el(top,'nav','zd-crumb');this.action(crumb,'论文库','zd-link',()=>plugin.openPapers(null,{forceLibrary:true,clearActive:true}),'library');if(paper){el(crumb,'span','','/');el(crumb,'span','zd-paper-crumb-title',paper.summary?.titleZh||paper.title);}btn(top,plugin.dailyServices.hasKey()?'MiniMax · 已配置':'配置 AI','zd-search',()=>plugin.openAISettings(),'settings-2');this.statusNode=el(this.main,'p','zd-paper-status',this.statusText);this.statusNode.setAttribute('role','status');this.stop=btn(this.main,'停止处理','zd-link',()=>{this.cancelled=true;this.stop.disabled=true;if(this.chatStreaming){this.chatUI?.cancel();this.statusNode.textContent='正在停止回答…';}else if(this.chatAbort){this.chatAbort.abort();this.statusNode.textContent='正在停止回答…';}else if(svc.layout.isRunning()){svc.layout.cancel();this.statusNode.textContent='正在停止 PDF 生成，已有文件保留。';}else this.statusNode.textContent='本次请求完成后停止。';},'square');this.stop.hidden=!this.busy;
   if(paper)await this.renderReader(paper,serial);else await this.renderLibrary(serial);this.setControls();this.leaf.updateHeader();}
  async renderLibrary(serial){const header=el(this.main,'header','zd-heading');const intro=el(header,'div');el(intro,'h1','','论文库');el(intro,'p','zd-date','读懂一篇，留下一点自己的判断。');this.action(header,'导入 PDF / 链接','zd-link',()=>plugin.openPaperImport(),'plus');
   const tabs=el(this.main,'div','zd-library-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','论文来源');
   for(const [id,label,icon]of [['local','本地论文','library'],['arxiv','搜索 arXiv','search'],['recommend','每日推荐','sparkles']]){const tab=btn(tabs,label,this.libraryMode===id?'is-active':'',async()=>{this.libraryMode=id;this.saveReadingState(false);await this.render();},icon);tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(this.libraryMode===id));}
   if(this.libraryMode==='recommend'){const area=el(this.main,'div','zd-recommendations');this.arxivUI=mountRecommendations(area,{svc,plugin});return;}
   if(this.libraryMode==='arxiv'){const area=el(this.main,'div','zd-arxiv');this.arxivUI=mountArxiv(area,{svc,plugin,state:this.discoveryState,categories:CATEGORIES});return;}
   const tools=el(this.main,'div','zd-directory-tools');const lab=el(tools,'label','zd-library-search');const icon=el(lab,'span','zd-icon');setIcon(icon,'search');const search=el(lab,'input','zd-paper-search');search.type='search';search.placeholder='搜索标题、作者或 arXiv 编号…';search.value=this.query;search.setAttribute('aria-label','搜索论文');const category=el(tools,'select','zd-sort zd-paper-category-filter');category.setAttribute('aria-label','筛选论文分类');const filters=el(this.main,'div','zd-filters');const list=el(this.main,'div','zd-paper-list');const papers=await svc.list();if(serial!==this.serial)return;for(const name of ['*','',...new Set([...CATEGORIES,...papers.map(p=>p.category).filter(Boolean)])]){const o=el(category,'option','',name==='*'?'全部分类':name||'未分类');o.value=name;}category.value=this.categoryFilter;category.onchange=()=>{this.categoryFilter=category.value;this.saveReadingState(false);draw();};const buttons=[];for(const [id,title]of [['all','全部'],['unread','待读'],['reading','在读'],['read','已读'],['today','今日阅读']]){const b=btn(filters,title,'',()=>{this.filter=id;this.saveReadingState(false);draw();});buttons.push([id,b]);}const draw=()=>{for(const [id,b]of buttons){b.classList.toggle('is-active',this.filter===id);b.setAttribute('aria-pressed',String(this.filter===id));}const q=this.query.toLowerCase().trim(),today=bjToday();const items=papers.filter(p=>(this.categoryFilter==='*'||(p.category||'')===this.categoryFilter)&&(this.filter==='all'||this.filter==='today'?this.filter==='all'||p.readDays.includes(today):p.status===this.filter)&&(!q||[p.title,p.titleZh,p.authors,p.source,...(p.collections||[]),...(p.tags||[])].join(' ').toLowerCase().includes(q)));list.empty();if(!items.length){const empty=el(list,'div','zd-paper-library-empty');el(empty,'h2','',papers.length?'没有找到匹配的论文':'为下一篇论文，留一个位置');el(empty,'p','',papers.length?'换一个关键词，或切换分类、阅读状态。':'从 PDF 或 arXiv 开始，把原文、译文、问题和读后笔记放在一起。');if(!papers.length)this.action(empty,'导入第一篇论文','zd-primary',()=>plugin.openPaperImport(),'plus');return;}el(list,'p','zd-paper-count',`${items.length} 篇论文`);for(const p of items){const row=this.action(list,'','zd-paper-card',()=>plugin.openPapers(p.id));const badge=el(row,'span','zd-paper-docicon');setIcon(badge,'file-text');const copy=el(row,'span','zd-paper-card-copy');el(copy,'strong','',p.titleZh||p.title);if(p.titleZh)el(copy,'span','zd-paper-en-title',p.title);if(p.authors)el(copy,'span','zd-muted',p.authors);const meta=el(copy,'span','zd-paper-card-meta');el(meta,'span','zd-paper-category-label',p.category||'未分类');el(meta,'span','',`${p.pages} 页`);el(meta,'span','',p.hasSummary?'已有摘要':'待整理');el(meta,'span','',p.source?.split('/').pop()||'本地 PDF');el(row,'span','zd-paper-badge',({unread:'待读',reading:'在读',read:'已读'})[p.status]||'待读');}};search.oninput=()=>{this.query=search.value;this.saveReadingState(false);draw();};draw();}
  async renderReader(paper,serial){this.page=Math.min(this.page,paper.pages.length);this.root.classList.toggle('is-summary',this.tab==='summary');const head=el(this.main,'header','zd-paper-heading');const info=el(head,'div');el(info,'h1','',paper.summary?.titleZh||paper.title);if(paper.summary?.titleZh)el(info,'p','zd-paper-en-title',paper.title);el(info,'p','zd-muted',[paper.pages.length+' 页',paper.source?.split('/').pop()].filter(Boolean).join(' · '));if(paper.authors){const authors=el(info,'details','zd-paper-authors');el(authors,'summary','','作者信息');el(authors,'p','',paper.authors);}const actions=el(head,'div','zd-paper-head-actions');this.action(actions,paper.category||'未分类','zd-link zd-paper-category-edit',()=>this.editCategory(paper),'folder');const status=el(actions,'select','zd-sort');status.setAttribute('aria-label','阅读状态');status.dataset.paperAction='';for(const [v,t]of [['unread','待读'],['reading','在读'],['read','已读']]){const o=el(status,'option','',t);o.value=v;}status.value=paper.status;status.onchange=()=>this.run('保存阅读状态…',()=>svc.update(paper.id,p=>p.status=status.value));this.action(actions,'问 Claudian','zd-secondary',()=>this.openAgentHandoff(paper),'sparkles');this.action(actions,'沉淀知识','zd-link',()=>plugin.captureKnowledge(paper.id,this.selection?.paperId===paper.id?this.selection:null),'notebook-pen');this.action(actions,'原始 PDF','zd-link',()=>plugin.openNote(paper.pdfPath,undefined,true),'external-link');
   const grid=el(this.main,'div','zd-paper-grid zd-paper-grid-full');this.reader=el(grid,'section','zd-paper-reader');const tabs=el(this.reader,'div','zd-paper-tabs');for(const [id,title]of [['summary','摘要'],['paper','论文']])this.action(tabs,title,this.tab===id?'is-active':'',async()=>{if(this.tab===id)return;this.saveReadingState(true);this.tab=id;this.saveReadingState(true);await this.render();});const panel=el(this.reader,'div','zd-paper-panel');
   if(this.tab==='summary'){
    this.reader.insertBefore(head,panel);
    this.renderSummary(panel,paper);
    const onSummaryScroll=()=>{if(this.tab==='summary'&&this.main){this.summaryScrollTop=Math.max(0,Math.round(this.main.scrollTop));this.saveReadingState(false);}};
    this.main.addEventListener('scroll',onSummaryScroll,{passive:true});
    this.mainScrollCleanup=()=>this.main?.removeEventListener('scroll',onSummaryScroll);
    if(this.summaryScrollTop>0){
     const targetScroll=this.summaryScrollTop;
     requestAnimationFrame(()=>{if(!this.closed&&serial===this.serial&&this.tab==='summary'&&this.main)this.main.scrollTop=targetScroll;});
    }
   }else await this.renderDocument(panel,paper,serial);}
  references(parent,ids,paper){const unique=[...new Set(ids)];if(!unique.length)return;const refs=el(parent,'div','zd-paper-refs');for(const id of unique){const block=c.blocks(paper).find(b=>b.id===id);if(!block)continue;const details=el(refs,'details','zd-paper-ref');el(details,'summary','',`第 ${block.page} 页 · ${id}`);el(details,'p','',block.text);this.action(details,'在论文中查看','zd-link',async()=>{this.page=block.page;this.pageFraction=0;this.tab='paper';this.mode='pdf';this.saveReadingState(true);await this.render();},'arrow-up-right');}}
  summaryParagraph(parent,text,ids,paper,cls=''){const paragraph=el(parent,'p',cls,(text||'').trim());const blocks=c.blocks(paper);const byPage=new Map();for(const id of [...new Set(ids||[])]){const block=blocks.find(b=>b.id===id);if(block){if(!byPage.has(block.page))byPage.set(block.page,[]);byPage.get(block.page).push(block);}}const citations=el(paragraph,'span','zd-summary-citations');for(const [page,items]of byPage){const ref=this.action(citations,`[p${page}]`,'zd-summary-cite',()=>{const modal=new Modal(app);modal.titleEl.textContent=`原文依据 · 第 ${page} 页`;for(const item of items){el(modal.contentEl,'p','zd-muted',item.id);el(modal.contentEl,'p','zd-summary-evidence',item.text);}this.action(modal.contentEl,'在论文中查看','zd-primary',async()=>{modal.close();this.page=page;this.pageFraction=0;this.tab='paper';this.mode='pdf';this.saveReadingState(true);await this.render();},'arrow-up-right');modal.open();});ref.setAttribute('aria-label',`查看第 ${page} 页的原文依据`);}return paragraph;}
  renderSummary(panel,paper){panel.classList.add('zd-summary-article');panel.oncontextmenu=e=>{const selection=panel.ownerDocument.getSelection();if(selection?.isCollapsed||!panel.contains(selection?.anchorNode))return;e.preventDefault();const text=selection.toString();new Menu().addItem(item=>item.setTitle('复制选中文字').setIcon('copy').onClick(()=>this.writeClipboard({plain:text,html:''}))).showAtMouseEvent(e);};if(!paper.summary){const empty=el(panel,'div','zd-paper-summary-empty');el(empty,'h2','','先抓住论文的主线');el(empty,'p','','从全文提取研究问题、核心方法、结果与局限。每个结论都能回到原文核对。');el(empty,'p','zd-muted',paper.chars<200?'这份 PDF 暂无可提取文字，需先 OCR 后导入。':`将分析全文 ${paper.pages.length} 页的提取文字；图表和公式请核对原始 PDF。`);this.action(empty,'生成中文摘要','zd-primary',()=>this.run('正在阅读全文并生成摘要…',()=>svc.summarize(paper.id)),'sparkles');}else{const s=paper.summary;const overview=el(panel,'section','zd-summary-intro');el(overview,'h2','','概览');const intro=this.summaryParagraph(overview,s.overview,s.overviewRefs,paper,'zd-summary-lead');if((s.overview||'').length>260){intro.classList.add('is-collapsed');const expand=btn(overview,'展开概览','zd-link',()=>{const collapsed=intro.classList.toggle('is-collapsed');expand.querySelector('span:last-child').textContent=collapsed?'展开概览':'收起概览';expand.setAttribute('aria-expanded',String(!collapsed));});expand.setAttribute('aria-expanded','false');}const quick=el(panel,'div','zd-summary-quick');this.action(quick,'阅读论文','zd-primary',async()=>{this.saveReadingState(true);this.tab='paper';this.saveReadingState(true);await this.render();},'file-text');btn(quick,'写阅读笔记','zd-link',()=>{const journal=panel.querySelector('.zd-paper-journal');journal.open=true;journal.scrollIntoView({block:'center',behavior:'smooth'});journal.querySelector('textarea').focus({preventScroll:true});},'pencil');const article=el(panel,'article','zd-summary-body');const bar=el(article,'header','zd-summary-bar');el(bar,'h2','','AI 解读');const copy=btn(quick,'复制摘要','zd-link',()=>this.copySummary(panel,paper),'copy');copy.setAttribute('aria-label','复制完整图文摘要');this.action(bar,'重新生成','zd-link',()=>this.run('正在重新整理全文…',()=>svc.summarize(paper.id)),'refresh-cw');const toc=el(article,'nav','zd-summary-toc');toc.setAttribute('aria-label','摘要章节');for(const [key,title]of [['problem','研究问题'],['method','核心方法'],['findings','主要结果'],['limitations','局限与待验证']]){if(!s[key]?.length)continue;const section=el(article,'section','zd-paper-summary-section');section.dataset.summarySection=key;const heading=el(section,'h3','',title);heading.tabIndex=-1;btn(toc,title,'zd-link',()=>{heading.scrollIntoView({block:'start',behavior:'smooth'});heading.focus({preventScroll:true});});for(const x of s[key])this.summaryParagraph(section,x.text,x.refs,paper);}this.loadSummaryFigures(panel,paper);el(article,'p','zd-summary-disclaimer','AI 解读基于论文提取文字。点击页码核对原文，图表与公式请以 PDF 为准。');}
   if(paper.zotero){const archive=el(panel,'details','zd-recommend-evidence');el(archive,'summary','','Zotero 分类与附件');el(archive,'p','',paper.zotero.collections.join(' / ')||'未分文件夹');el(archive,'p','',paper.zotero.tags.join(' · '));for(const a of paper.zotero.attachments)btn(archive,a.name,'zd-link',()=>plugin.openNote(a.path,undefined,true),'file-text');const path=`${c.ROOT}/${paper.id}/Zotero资料.md`;btn(archive,'查看迁入的笔记与批注','zd-link',()=>plugin.openNote(path),'notebook-pen');}
   const journal=el(panel,'details','zd-paper-journal');el(journal,'summary','','我的阅读笔记');const note=el(journal,'textarea','zd-paper-note');note.value=paper.noteDraft||'';note.placeholder='对我的项目有什么启发？哪些结论还需要验证？';note.setAttribute('aria-label','论文阅读想法');let saving=Promise.resolve();note.oninput=()=>{const value=note.value;saving=saving.catch(()=>{}).then(()=>svc.update(paper.id,p=>p.noteDraft=value)).catch(()=>{this.statusNode.textContent='阅读想法草稿未保存，请勿关闭页面。';});};const foot=el(journal,'div','zd-paper-journal-foot');el(foot,'span','zd-muted','保存到今日记录，并保留独立阅读笔记。');this.action(foot,'保存今日阅读','zd-primary',()=>this.run('正在保存阅读记录…',async()=>{await saving;const r=await svc.saveReading(paper.id,bjToday(),note.value);new Notice(r.duplicate?'已更新今天的阅读记录。':'已保存到今日记录与阅读笔记。');}),'check');if(app.vault.getAbstractFileByPath(`${c.ROOT}/${paper.id}/阅读笔记.md`))this.action(journal,'打开阅读笔记','zd-link',()=>plugin.openNote(`${c.ROOT}/${paper.id}/阅读笔记.md`),'file-text');}
  async writeClipboard(content){const {clipboard,nativeImage}=require('electron');if(content.image){clipboard.writeImage(nativeImage.createFromDataURL(content.image));}else clipboard.write({text:content.plain,html:content.html});}
  async copySummary(panel,paper){const button=panel.querySelector('[aria-label="复制完整图文摘要"]');if(button){button.disabled=true;button.querySelector('span:last-child').textContent='正在复制…';}try{const figures=await (panel.figurePromise||Promise.resolve([]));await this.writeClipboard(summaryExport(paper,figures));new Notice('已复制完整摘要，可粘贴到笔记或文档。');}finally{if(button?.isConnected){button.disabled=false;button.querySelector('span:last-child').textContent='复制摘要';}}}
  loadSummaryFigures(panel,paper){const loading=el(panel.querySelector('.zd-summary-quick'),'span','zd-summary-image-status','正在提取论文配图…');const show=async()=>{try{const figures=await svc.figures(paper);if(!panel.isConnected)return figures;for(const f of figures){const figure=el(panel,'figure','zd-summary-figure');const image=el(figure,'img');image.src=f.dataUrl;image.alt=f.caption;image.width=f.width;image.height=f.height;image.loading='lazy';image.tabIndex=0;image.setAttribute('aria-label',`${f.label}，点击放大`);const zoom=()=>{const modal=new Modal(app);modal.modalEl.addClass('zd-figure-modal');modal.titleEl.textContent=`${f.label} · 原文第 ${f.page} 页`;const full=el(modal.contentEl,'img','zd-summary-full-image');full.src=f.dataUrl;full.alt=f.caption;el(modal.contentEl,'p','zd-summary-image-caption',f.caption);btn(modal.contentEl,'复制图片','zd-link',async()=>{await this.writeClipboard({image:f.dataUrl});new Notice('已复制图片。');},'copy');modal.open();};image.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();new Menu().addItem(item=>item.setTitle('复制图片').setIcon('copy').onClick(async()=>{await this.writeClipboard({image:f.dataUrl});new Notice('已复制图片。');})).addItem(item=>item.setTitle('放大查看').setIcon('maximize').onClick(zoom)).showAtMouseEvent(e);};image.onclick=zoom;image.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();zoom();}};el(figure,'figcaption','zd-summary-image-caption',f.caption);const tools=el(figure,'div','zd-summary-image-tools');btn(tools,`原文第 ${f.page} 页`,'zd-link',async()=>{this.page=f.page;this.pageFraction=0;this.tab='paper';this.mode='pdf';this.saveReadingState(true);await this.render();},'arrow-up-right');btn(tools,'复制图片','zd-link',async()=>{await this.writeClipboard({image:f.dataUrl});new Notice('已复制图片。');},'copy');const target=f.section==='overview'?panel.querySelector('.zd-summary-body'):panel.querySelector(`[data-summary-section="${f.section}"]`);if(f.section==='overview'&&target)panel.insertBefore(figure,target);else (target||panel).append(figure);}return figures;}catch(e){if(panel.isConnected){loading.textContent='配图提取失败';btn(loading,'重试','zd-link',()=>{loading.remove();this.loadSummaryFigures(panel,paper);});}return [];}finally{if(loading.textContent==='正在提取论文配图…')loading.remove();}};panel.figurePromise=show();}
  editCategory(paper){const modal=new Modal(app);modal.titleEl.textContent='论文分类';const label=el(modal.contentEl,'p','zd-muted','选择一个主题，也可以输入自己的分类。');const input=el(modal.contentEl,'input','zd-paper-category-input');input.type='text';input.maxLength=40;input.value=paper.category||'';input.placeholder='未分类';input.setAttribute('aria-label','分类名称');const choices=el(modal.contentEl,'div','zd-filters');const add=name=>btn(choices,name||'未分类','',()=>{input.value=name;input.focus();});add('');CATEGORIES.forEach(add);svc.list().then(records=>{if(!modal.contentEl.isConnected)return;[...new Set(records.map(p=>p.category).filter(n=>n&&!CATEGORIES.includes(n)))].forEach(add);}).catch(()=>{});const save=btn(modal.contentEl,'保存分类','mod-cta',async()=>{save.disabled=true;try{await svc.update(paper.id,p=>p.category=input.value.trim().replace(/[\r\n\t]/g,' ').slice(0,40));const updated=await svc.load(paper.id);paper.category=updated.category;const button=this.root?.querySelector('.zd-paper-category-edit span:last-child');if(this.id===paper.id&&button)button.textContent=paper.category||'未分类';modal.close();}finally{save.disabled=false;}});input.onkeydown=e=>{if(e.key==='Enter')save.click();};modal.open();input.focus();}
  async renderDocument(panel,paper,serial){this.disposeReader?.();panel.empty();const tools=el(panel,'div','zd-paper-reader-tools');const modes=el(tools,'div','zd-paper-modes');for(const [id,title]of [['pdf','原文 PDF'],['bilingual','中英对照'],['zh','中文译文']])this.action(modes,title,this.mode===id?'is-active':'',async()=>{if(this.mode===id)return;this.saveReadingState(true);this.mode=id;this.saveReadingState(true);await this.renderDocument(panel,paper,serial);});const pager=el(tools,'div','zd-paper-pager');const page=el(pager,'input','zd-paper-page-input');page.type='number';page.min='1';page.max=String(paper.pages.length);page.value=String(this.page);page.setAttribute('aria-label','PDF 页码');page.onchange=()=>this.goPage(Number(page.value));el(pager,'span','',`/ ${paper.pages.length} 页 · 上下滚动`);const zoom=el(tools,'div','zd-paper-zoom');const resize=value=>{this.pdfZoom=value;fit.querySelector('span:last-child').textContent=value===1?'适宽':Math.round(value*100)+'%';this.pdfReader?.resize();this.saveReadingState(false);};this.action(zoom,'','zd-link',()=>resize(Math.max(.5,this.pdfZoom-.25)),'zoom-out').setAttribute('aria-label','缩小 PDF');const fit=this.action(zoom,this.pdfZoom===1?'适宽':Math.round(this.pdfZoom*100)+'%','zd-link',()=>resize(1));fit.setAttribute('aria-label','PDF 适合宽度');this.action(zoom,'','zd-link',()=>resize(Math.min(2,this.pdfZoom+.25)),'zoom-in').setAttribute('aria-label','放大 PDF');
   const interaction=el(tools,'div','zd-paper-interaction');interaction.setAttribute('role','group');interaction.setAttribute('aria-label','PDF 阅读工具');const toolButtons=[];for(const [id,label,icon]of [['select','选择文字','text-cursor'],['hand','拖动','hand']]){const b=btn(interaction,label,this.pdfTool===id?'is-active':'',()=>{this.pdfTool=id;this.pdfReader?.setTool(id);this.root.querySelector('.zd-selection-tools')?.remove();for(const [key,button]of toolButtons){button.classList.toggle('is-active',key===id);button.setAttribute('aria-pressed',String(key===id));}this.saveReadingState(false);},icon);b.setAttribute('aria-label',id==='hand'?'手形拖动 PDF':'选择 PDF 文字');b.setAttribute('aria-pressed',String(this.pdfTool===id));b.title=id==='hand'?'拖动查看放大后的页面；选择模式下按住空格也可临时拖动':'选择文字，引用到论文对话';toolButtons.push([id,b]);}
   if(this.mode!=='pdf'&&!(this.mode==='zh'?paper.layoutPdf?.monoPath:paper.layoutPdf?.dualPath)){const empty=el(panel,'div','zd-paper-translation-empty');el(empty,'h2','','生成保留版式的译文 PDF');el(empty,'p','','一次生成中文 PDF 和中英对照 PDF，保留图表、公式及页面布局。');this.action(empty,'生成中文与对照 PDF','zd-primary',()=>this.generatePdf(paper),'languages');return;}
   if(this.mode!=='pdf'){const header=el(panel,'div','zd-paper-translation-head');el(header,'span','zd-muted',this.mode==='zh'?'中文 PDF · 保留版式':'中英对照 PDF · 保留原有排版');this.action(header,'打开 PDF','zd-link',()=>plugin.openNote(this.mode==='zh'?paper.layoutPdf.monoPath:paper.layoutPdf.dualPath,undefined,true),'external-link');}
   const stage=el(panel,'div','zd-paper-stage zd-paper-continuous');stage.tabIndex=0;stage.setAttribute('aria-label','论文 PDF，向下滚动阅读下一页');this.pdfReader=continuousPdf({stage,tool:this.pdfTool,getPdf:()=>svc.pdf(paper,this.mode),getZoom:()=>this.pdfZoom,startPage:this.page,startFraction:this.pageFraction,onPage:n=>{this.page=n;page.value=String(n);},onScroll:pos=>{this.page=pos.page;this.pageFraction=pos.fraction;page.value=String(pos.page);this.saveReadingState(false);},getTextLayer:async()=>(await loadPdfJs()).TextLayer,onSelection:selection=>{this.selection={...selection,mode:this.mode,paperId:paper.id};claudianPdfChip.setSelection({paper,mode:this.mode,page:this.page,selection:this.selection,onDismiss:()=>{this.selection=null;this.root?.querySelector('.zd-selection-tools')?.remove();}});this.showSelectionTools(selection.rect,paper);}});const reader=this.pdfReader;this.disposeReader=()=>{reader.dispose();if(this.pdfReader===reader)this.pdfReader=null;};await reader.ready;this.setControls();
  }
  async generatePdf(paper,force=false){await this.run('正在生成保留版式的 PDF…',()=>svc.layout.generate(paper.id,text=>{if(!this.closed){this.statusText=text;this.statusNode.textContent=text;}},{force}));}

  async goPage(n){if(!Number.isInteger(n)||n<1||n>this.paper.pages.length)return;this.page=n;this.pageFraction=0;this.pdfReader?.go(n,0);this.saveReadingState(false);}
  async sendSelectionToClaudian(paper,selection,question){
   claudianPdfChip.clear();
   this.selection=null;
   const prompt=buildClaudianChatPrompt({paper,mode:this.mode,page:selection?.page||this.page,selection,question,includeFullContext:true});
   const res=await sendToClaudian(app,prompt,{
    fallbackToRecentSession:true,
    preferredSessionId:plugin.data.paperClaudianSessionId||'',
    notify:(msg,ms)=>new Notice(msg,ms)
   });
   if(res?.sessionId&&plugin.data.paperClaudianSessionId!==res.sessionId){
    void plugin.transact(d=>{d.paperClaudianSessionId=res.sessionId;}).catch(()=>{});
   }
  }
  showSelectionTools(rect,paper){this.root.querySelector('.zd-selection-tools')?.remove();if(!rect||this.busy)return;const bar=el(this.root,'div','zd-selection-tools');bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','选中文字操作');bar.onmousedown=e=>e.preventDefault();const curSel=this.selection?.paperId===paper.id?{...this.selection}:null;for(const [label,question]of [['解释','请直接解释选中的内容，说明关键概念和上下文含义。'],['翻译','请把选中的内容准确翻译成简体中文，保留关键英文术语。']])this.action(bar,label,'zd-link',()=>{bar.remove();return this.sendSelectionToClaudian(paper,curSel,question);});this.action(bar,'问 Claudian','zd-link',()=>{bar.remove();if(curSel)claudianPdfChip.setSelection({paper,mode:this.mode,page:this.page,selection:curSel,onDismiss:()=>{this.selection=null;}});claudianPdfChip.focusInput();});const agentBtn=this.action(bar,'模板','zd-link zd-selection-agent',()=>{bar.remove();this.openAgentHandoff(paper,curSel);});agentBtn.dataset.paperAgentTrigger='selection';const origin=this.root.getBoundingClientRect();const barWidth=bar.offsetWidth||300;bar.style.left=Math.max(12,Math.min(rect.left-origin.left,Math.max(12,this.root.clientWidth-barWidth-12)))+'px';bar.style.top=Math.max(12,rect.top-origin.top-44)+'px';this.root.querySelector('.zd-paper-stage')?.addEventListener('scroll',()=>bar.remove(),{once:true});}
  openAgentHandoff(paper,explicitSelection,preferredAction){
   const initialSelection=explicitSelection!==undefined?explicitSelection:(this.selection?.paperId===paper.id?this.selection:null);
   const noteExists=!!app.vault.getAbstractFileByPath(`${c.ROOT}/${paper.id}/阅读笔记.md`);
   let action=preferredAction||'ask',includeSelection=!!initialSelection?.text,sending=false;
   const modal=new Modal(app);modal.modalEl.addClass('zd-daily-modal');modal.modalEl.addClass('zd-agent-modal');modal.titleEl.textContent='交给 Agent（Claudian）';
   const ctx=el(modal.contentEl,'div','zd-agent-context');
   el(ctx,'strong','',paper.summary?.titleZh||paper.title);
   el(ctx,'p','zd-muted',`${VERSION_LABELS[this.mode]||'原文'} · 第 ${this.page} 页 / 共 ${paper.pages.length} 页`);
   if(initialSelection?.text){
    const toggle=el(ctx,'label','zd-agent-selection-toggle');const box=el(toggle,'input');box.type='checkbox';box.checked=true;box.onchange=()=>{includeSelection=box.checked;updatePreview();};el(toggle,'span','',`附带当前选中原文（第 ${initialSelection.page||this.page} 页）`);
    el(ctx,'blockquote','zd-agent-quote',initialSelection.text);
   }
   const presets=el(modal.contentEl,'div','zd-agent-presets');presets.setAttribute('role','radiogroup');presets.setAttribute('aria-label','预设动作');
   const presetButtons=new Map();
   const questionWrap=el(modal.contentEl,'div','zd-agent-question-wrap');
   el(questionWrap,'label','zd-muted','自由提问（输入一句话）');
   const questionInput=el(questionWrap,'textarea','zd-agent-question');questionInput.rows=3;questionInput.maxLength=2000;questionInput.placeholder='例如：解释这段的核心公式推导，并说明与主流 VLA 方法的差异。';questionInput.setAttribute('aria-label','交给 Agent 的自由提问');
   const previewDetails=el(modal.contentEl,'details','zd-agent-preview');el(previewDetails,'summary','','查看将发送的提示词');const previewPre=el(previewDetails,'pre','');
   const statusEl=el(modal.contentEl,'p','zd-paper-modal-status');statusEl.setAttribute('role','alert');
   const build=()=>buildAgentPrompt({paper,action,question:questionInput.value,mode:this.mode,page:this.page,selection:includeSelection?initialSelection:null,noteExists});
   const updatePreview=()=>{
    for(const [id,node]of presetButtons){const active=id===action;node.classList.toggle('is-active',active);node.setAttribute('aria-checked',String(active));}
    questionWrap.hidden=action!=='ask';
    statusEl.textContent='';
    try{previewPre.textContent=build();}catch(e){previewPre.textContent=e.message;}
   };
   for(const preset of PRESETS){
    const card=el(presets,'button','zd-agent-preset');card.type='button';card.setAttribute('role','radio');card.dataset.agentPreset=preset.id;
    el(card,'strong','',preset.label);el(card,'span','',preset.description);
    card.onclick=()=>{action=preset.id;updatePreview();if(action==='ask')questionInput.focus();};
    presetButtons.set(preset.id,card);
   }
   questionInput.oninput=updatePreview;
   const foot=el(modal.contentEl,'div','zd-agent-actions');
   const copyBtn=btn(foot,'复制提示词','zd-link',async()=>{
    try{const text=build();await copyTextToClipboard(text);new Notice('已复制提示词到剪贴板。');}catch(e){statusEl.textContent=e.message||'复制失败。';}
   },'copy');
   const submitBtn=btn(foot,'发送给 Claudian','mod-cta',async()=>{
    if(sending)return;
    let prompt;
    try{prompt=build();}catch(e){statusEl.textContent=e.message;if(action==='ask')questionInput.focus();return;}
    sending=true;submitBtn.disabled=true;copyBtn.disabled=true;
    try{
     const res=await sendToClaudian(app,prompt,{fallbackToRecentSession:true,preferredSessionId:plugin.data.paperClaudianSessionId||'',notify:(msg,ms)=>new Notice(msg,ms)});
     if(res?.sessionId&&plugin.data.paperClaudianSessionId!==res.sessionId){
      void plugin.transact(d=>{d.paperClaudianSessionId=res.sessionId;}).catch(()=>{});
     }
     modal.close();
    }catch(e){
     statusEl.textContent=e.message||'发送失败。';
    }finally{
     sending=false;submitBtn.disabled=false;copyBtn.disabled=false;
    }
   },'send');
   questionInput.onkeydown=e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey||!e.shiftKey)){e.preventDefault();submitBtn.click();}};
   updatePreview();
   modal.open();
   if(action==='ask')questionInput.focus();
   return modal;
  }
  renderChat(grid,paper){
   const wrap=el(grid,'div','zd-paper-chat-wrap');const chat=el(wrap,'aside','zd-paper-chat zd-assistant-chat');
   this.chatResize=mountChatResize({grid,wrap,initial:plugin.data.paperChatWidth,onSave:width=>plugin.transact(d=>{d.paperChatWidth=width;}),onError:e=>new Notice('对话栏宽度未保存：'+e.message)});
   this.chatUI=mountPaperChat(chat,{app,svc,paper,selection:this.selection?.paperId===paper.id?this.selection:null,page:()=>this.page,mode:()=>this.mode,
    claudianSessionId:plugin.data.paperClaudianSessionId||'',
    onSessionChange:sid=>{if(sid&&plugin.data.paperClaudianSessionId!==sid)void plugin.transact(d=>{d.paperClaudianSessionId=sid;}).catch(()=>{});},
    openLink:(path,line)=>plugin.openNote(path,line),
    onHandOff:()=>this.openAgentHandoff(paper),
    onSelectionChange:value=>{this.selection=value?{...value,paperId:paper.id}:null;if(!value){this.root.querySelector('.zd-selection-tools')?.remove();const selected=this.root.ownerDocument.getSelection();if(selected&&this.root.querySelector('.zd-paper-stage')?.contains(selected.anchorNode))selected.removeAllRanges();}},
    onBusy:value=>{if(value)this.root.querySelector('.zd-selection-tools')?.remove();this.busy=value;this.chatStreaming=value;this.setControls();},
    preview:ids=>{const modal=new Modal(app);modal.titleEl.textContent='论文原文依据';this.references(modal.contentEl,ids,paper);modal.contentEl.querySelectorAll('details').forEach(d=>d.open=true);modal.open();},
    rename:(thread,save)=>{const modal=new Modal(app);modal.titleEl.textContent='会话名称';const input=el(modal.contentEl,'input');input.value=thread.title;input.maxLength=40;input.setAttribute('aria-label','会话名称');btn(modal.contentEl,'保存','zd-primary',async()=>{await save(input.value);modal.close();});modal.open();input.focus();}
   });
   this.renderSelection=()=>this.chatUI?.setSelection(this.selection?.paperId===paper.id?this.selection:null);
  }

 }
 plugin.registerView(TYPE,leaf=>new PaperView(leaf));
 plugin.openPapers=async(id,options={})=>{
  if(id&&!c.ID.test(id))throw new Error('论文标识无效。');
  const applyTarget=async leaf=>{
   const resolved=resolveOpenTarget(paperSession,id,options);
   paperSession=resolved.nextStore;
   schedulePersist(!!options.clearActive);
   const target=resolved.state;
   if(leaf.view.busy&&leaf.view.id!==target.id)throw new Error('请等待当前处理完成，或停止后续翻译。');
   const same=leaf.view.id===target.id&&target.id!==null;
   if(same){
    leaf.view.captureLivePosition?.();
    await leaf.view.setState({...target,tab:options.tab||leaf.view.tab,mode:options.mode||leaf.view.mode,page:Number.isInteger(options.page)?options.page:leaf.view.page,pageFraction:Number.isInteger(options.page)?0:leaf.view.pageFraction,pdfZoom:leaf.view.pdfZoom,pdfTool:leaf.view.pdfTool,summaryScrollTop:leaf.view.summaryScrollTop});
   }else{
    await leaf.view.setState(target);
   }
  };
  if(plugin.navigate){
   return plugin.navigate(TYPE,applyTarget);
  }
  if(plugin.openingPapers)await plugin.openingPapers;const operation=(async()=>{let leaf=plugin.getWorkbenchLeaf?plugin.getWorkbenchLeaf(TYPE):(app.workspace.getLeavesOfType(TYPE)[0]||app.workspace.getLeaf('tab'));if(leaf.view?.getViewType?.()!==TYPE)await leaf.setViewState({type:TYPE,active:true});await app.workspace.revealLeaf(leaf);if(leaf.isDeferred)await leaf.loadIfDeferred();await applyTarget(leaf);app.workspace.setActiveLeaf(leaf,{focus:true});return leaf;})();plugin.openingPapers=operation;try{return await operation;}finally{if(plugin.openingPapers===operation)plugin.openingPapers=null;}
 };
 plugin.openArxivSearch=()=>plugin.openPapers(null,{libraryMode:'arxiv',forceLibrary:true,clearActive:false});
 plugin.openRecommendations=()=>plugin.openPapers(null,{libraryMode:'recommend',forceLibrary:true,clearActive:false});
 plugin.addCommand({id:'daily-papers',name:'打开每日论文推荐',callback:()=>plugin.openRecommendations()});
 plugin.addCommand({id:'search-arxiv',name:'搜索 arXiv 论文',callback:()=>plugin.openArxivSearch()});
 plugin.addCommand({id:'open-papers',name:'打开论文库',callback:()=>plugin.openPapers()});plugin.addCommand({id:'import-paper',name:'导入论文',callback:()=>plugin.openPaperImport()});
};
