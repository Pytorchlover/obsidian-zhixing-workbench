'use strict';
const {renderNav}=require('./sidebar-nav');
const {ItemView,Modal,Notice,Setting,setIcon,moment,requestUrl}=require('obsidian');
const core=require('./daily-core');
const {fastRead}=require('./fast-read');
const TYPE='zhixing-daily',FOLDER='projects/个人工作台/日记';
const el=(p,t,c,text)=>p.createEl(t,{cls:c,text});
function button(p,text,cls,fn,icon){const b=el(p,'button','zd-btn '+(cls||''));b.type='button';if(icon){const s=el(b,'span','zd-icon');setIcon(s,icon);}el(b,'span','',text);b.onclick=async()=>{if(b.disabled)return;try{await fn();}catch(e){new Notice(e.message||'操作未完成');}};return b;}
function sidebar(root,plugin){const side=el(root,'aside','zd-side');const brand=el(side,'div','zd-brand');const s=el(brand,'span','zd-icon');setIcon(s,'sprout');el(brand,'span','','知行之间');const nav=el(side,'nav','zd-nav');nav.setAttribute('aria-label','个人空间导航');renderNav(nav,plugin,button,{active:'daily'});el(side,'p','zd-side-label','研究领域');for(const [title,path]of [['VLA 与具身模型','VLA MOC'],['世界模型','世界模型 MOC'],['数据采集','数据采集 MOC'],['机器人工程','机器人工程 MOC'],['Agent 与工具','Agent 学习 MOC']])button(side,title,'zd-topic',()=>plugin.openDirectory(path),'circle-small');require('./theme').slot(side);}
module.exports=function installDaily(plugin){
 const app=plugin.app;let store;
 try{store=new core.LocalStore(app.vault.adapter.basePath,require('electron').remote?.safeStorage);}catch(e){plugin.dailyStorageError=e.message;}
 const needStore=()=>{if(!store)throw new Error(plugin.dailyStorageError||'本机加密存储不可用。');return store;};
 plugin.dailyServices={
  hasKey:()=>!!store?.data.key,
  async organize(raw,kind,day){const key=needStore().data.key;if(!key)throw new Error('请先配置 MiniMax 国区 API 密钥。');const args=core.makeRequest(raw,kind,day,key);let timer;try{return core.parseResponse(await Promise.race([requestUrl(args),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('整理超时，请稍后手动重试；原文已保留。')),120000);})]));}catch(e){if(/^(密钥|当前密钥|请求受限|MiniMax|整理|模型|未收到)/.test(e.message||''))throw e;throw new Error('连接 MiniMax 失败，请检查网络后重试；原文已保留。');}finally{clearTimeout(timer);}},
  async save(day,draft){if(!core.validDay(day))throw new Error('记录日期无效。');const entry=core.entryMarkdown(draft),file=await plugin.ensureDaily(day);let duplicate=false;await app.vault.process(file,content=>{if(content.includes(entry.marker)){duplicate=true;return content;}let text=plugin.appendDailySection(content,'工作记录',entry.block);if(entry.tasks.length)text=plugin.appendDailySection(text,'今日待办',entry.tasks.join('\n'));return text;});return{file,duplicate};},
  store:()=>needStore()
 };
 class AISettings extends Modal{
  onOpen(){this.modalEl.addClass('zd-daily-modal');this.contentEl.addClass('zd-ai-settings');el(this.contentEl,'h2','','MiniMax 整理设置');el(this.contentEl,'p','',core.MODEL+' · 国区接口');el(this.contentEl,'p','','每日记录只在主动整理时发送本次文本与日期；论文摘要、翻译和问答只在主动操作时发送对应论文的提取文字与问题。不会自动发送其他笔记或音频。');el(this.contentEl,'p','','密钥与草稿使用系统加密，保存在本机知识库之外，不随 iCloud 知识库同步。');
   let input;new Setting(this.contentEl).setName('国区 API 密钥').setDesc(plugin.dailyServices.hasKey()?'已配置；留空保留现有密钥。':'未配置，请粘贴你的 Token Plan / M Plan 国区密钥。').addText(t=>{input=t.inputEl;input.type='password';input.autocomplete='off';input.spellcheck=false;input.setAttribute('aria-label','MiniMax API 密钥');t.setPlaceholder('粘贴密钥，不显示已存密钥');});
   const status=el(this.contentEl,'p','zd-ai-status');status.setAttribute('role','status');
   new Setting(this.contentEl).addButton(b=>b.setButtonText('保存配置').setCta().onClick(()=>{try{if(input.value.trim())needStore().setKey(input.value);else if(!plugin.dailyServices.hasKey())throw new Error('请先填写 API 密钥。');input.value='';status.textContent='已加密保存。点击 AI 整理后会验证模型权限。';this.refreshViews();}catch(e){status.textContent=e.message;}})).addButton(b=>b.setButtonText('清除密钥').onClick(()=>{try{needStore().setKey('');input.value='';status.textContent='密钥已清除，草稿仍保留。';this.refreshViews();}catch(e){status.textContent=e.message;}}));
   new Setting(this.contentEl).setDesc('模型请求可能消耗你的套餐额度。密钥保存不代表权限已验证。').addButton(b=>b.setButtonText('完成').onClick(()=>this.close()));
  }
  refreshViews(){for(const leaf of app.workspace.getLeavesOfType(TYPE))leaf.view.updateKey();}
  onClose(){this.contentEl.empty();}
 }
 plugin.openAISettings=()=>{plugin.dailySettingsModal=new AISettings(app);plugin.dailySettingsModal.open();return plugin.dailySettingsModal;};
 plugin.register(()=>plugin.dailySettingsModal?.close());
 class DailyView extends ItemView{
  constructor(leaf){super(leaf);this.day=moment().format('YYYY-MM-DD');this.busy=false;this.closed=false;this.revision=0;}
  getViewType(){return TYPE;}getDisplayText(){return '每日记录 · '+this.day;}getIcon(){return 'calendar-days';}getState(){return{day:this.day};}
  async setState(state){this.pendingInit=false;const day=state?.day||moment().format('YYYY-MM-DD');if(!core.validDay(day))throw new Error('请选择有效日期。');if(this.busy&&day!==this.day)return;if(this.root&&day===this.day)return;this.day=day;void this.render();}
  async onOpen(){this.closed=false;this.contentEl.addClass('zd-view');this.pendingInit=true;queueMicrotask(()=>{if(!this.closed&&this.pendingInit){this.pendingInit=false;void this.render();}});}
  async onClose(){this.closed=true;this.pendingInit=false;this.revision++;this.contentEl.removeClass('zd-view');}
  persist(){try{needStore().setDraft(this.day,this.draft);this.draftStatus.textContent='草稿已保存';this.localError='';return true;}catch(e){this.localError=e.message;this.draftStatus.textContent='草稿未保存';this.message.textContent=e.message;return false;}}
  currentResult(){return !!this.draft.result&&this.draft.sourceRaw===this.draft.raw&&this.draft.sourceKind===this.draft.kind;}
  async render(){
   this.revision++;this.contentEl.empty();this.draft=store?store.getDraft(this.day):core.freshDraft();this.root=el(this.contentEl,'div','zd zd-daily');sidebar(this.root,plugin);const main=el(this.root,'main','zd-main');const top=el(main,'div','zd-top');el(top,'div','zd-crumb','个人空间 / 每日记录');this.keyButton=button(top,'','zd-search',()=>plugin.openAISettings(),'settings-2');this.updateKey();
   const header=el(main,'header','zd-heading');const intro=el(header,'div');el(intro,'h1','','每日记录');el(intro,'p','zd-date','先记下来，让思路慢慢清晰。');const dates=el(header,'div','zd-daily-date');const prev=button(dates,'','zd-link',()=>this.moveDay(-1),'chevron-left');prev.setAttribute('aria-label','前一天');this.dateInput=el(dates,'input','zd-daily-day');this.dateInput.type='date';this.dateInput.value=this.day;this.dateInput.setAttribute('aria-label','记录日期');this.dateInput.onchange=async()=>{try{await plugin.openDaily(this.dateInput.value);}catch(e){this.dateInput.value=this.day;new Notice(e.message);}};const next=button(dates,'','zd-link',()=>this.moveDay(1),'chevron-right');next.setAttribute('aria-label','后一天');this.dayButtons=[prev,next];
   const work=el(main,'div','zd-daily-work');const composer=el(work,'section','zd-daily-paper');const ch=el(composer,'div','zd-daily-head');el(ch,'h2','','随手记');this.draftStatus=el(ch,'span','zd-muted','草稿自动保存');const modes=el(composer,'div','zd-daily-modes');this.modeButtons=[];for(const kind of core.KINDS){const b=button(modes,kind,kind===this.draft.kind?'is-active':'',()=>{if(this.busy)return;this.draft.kind=kind;this.modeButtons.forEach(x=>x.classList.toggle('is-active',x.textContent===kind));this.persist();this.drawResult();this.updateAction();});this.modeButtons.push(b);}
   const wrap=el(composer,'div','zd-daily-input-wrap');this.input=el(wrap,'textarea','zd-daily-input');this.input.placeholder='今天推进了什么？遇到了什么问题？';this.input.setAttribute('aria-label','原始记录');this.input.maxLength=16000;this.input.value=this.draft.raw;const inf=el(wrap,'div','zd-daily-input-foot');el(inf,'span','','使用豆包输入法语音输入');this.count=el(inf,'span','',this.draft.raw.length+' 字');
   this.input.addEventListener('input',()=>{this.draft.raw=this.input.value;this.count.textContent=this.draft.raw.length+' 字';this.persist();this.drawResult();this.updateAction();});
   const cf=el(composer,'div','zd-daily-foot');this.rawSave=button(cf,'仅保存原文','zd-link',()=>this.save(false),'file-plus-2');this.aiButton=button(cf,'AI 整理','zd-primary',()=>this.organize(),'sparkles');
   this.message=el(composer,'p','zd-daily-message');this.message.setAttribute('role','status');if(plugin.dailyStorageError){this.message.textContent=plugin.dailyStorageError;this.draftStatus.textContent='草稿未保存';}
   this.preview=el(work,'section','zd-daily-paper');this.drawResult();this.updateAction();
   const records=el(main,'section','zd-daily-records');const rh=el(records,'div','zd-section-head');el(rh,'h2','','当天记录');const actions=el(rh,'div');button(actions,'刷新','zd-link',()=>this.loadRecords(),'refresh-cw');button(actions,'查看原笔记','zd-link',()=>this.openSource(),'file-text');this.records=el(records,'div','zd-daily-timeline');await this.loadRecords();this.leaf.updateHeader();
  }
  updateKey(){if(this.keyButton)this.keyButton.querySelector('span:last-child').textContent=plugin.dailyServices.hasKey()?'MiniMax · 已配置':'MiniMax · 未配置';this.updateAction();}
  updateAction(){if(!this.aiButton)return;this.aiButton.disabled=this.busy||!this.draft.raw.trim();this.rawSave.disabled=this.busy||!this.draft.raw.trim();this.aiButton.querySelector('span:last-child').textContent=this.busy?'正在整理…':plugin.dailyServices.hasKey()?'AI 整理':'配置 AI';}
  async moveDay(n){if(this.busy)throw new Error('请等待当前操作完成。');await plugin.openDaily(moment(this.day).add(n,'day').format('YYYY-MM-DD'));}
  async openSource(line){const file=await plugin.ensureDaily(this.day);return plugin.openNote(file.path,line,true);}
  setBusy(value){this.busy=value;this.input.readOnly=value;this.aiButton.disabled=value;this.aiButton.querySelector('span:last-child').textContent=value?'正在整理…':'AI 整理';this.rawSave.disabled=value;this.dateInput.disabled=value;for(const b of [...this.modeButtons,...this.dayButtons])b.disabled=value;this.preview.querySelectorAll('button,input,textarea').forEach(b=>b.disabled=value);this.updateAction();}
  async organize(){if(this.busy)return;if(!this.draft.raw.trim()){this.message.textContent='先输入一段记录。';this.input.focus();return;}if(!plugin.dailyServices.hasKey()){this.message.textContent='配置国区 MiniMax 密钥后，即可整理；也可以先保存原文。';plugin.openAISettings();return;}if(!this.persist())return;
   this.setBusy(true);this.message.textContent='正在整理，原文已保存在本机草稿中…';const request=this.revision;try{const result=await plugin.dailyServices.organize(this.draft.raw,this.draft.kind,this.day);if(this.closed||request!==this.revision)return;this.draft.result=result;this.draft.sourceRaw=this.draft.raw;this.draft.sourceKind=this.draft.kind;this.draft.selected=result.tasks.map((_,i)=>i);this.draft.dates={};this.persist();if(!this.closed&&request===this.revision){this.drawResult();this.message.textContent=this.localError||'整理完成。请确认内容与待办，再保存到笔记。';}}catch(e){if(!this.closed)this.message.textContent=e.message;}finally{if(!this.closed)this.setBusy(false);else this.busy=false;}
  }
  drawResult(tab='result'){
   this.preview.empty();const h=el(this.preview,'div','zd-daily-head');el(h,'h2','','整理预览');if(this.draft.result)el(h,'span','zd-muted','保存前可修改');
   if(!this.draft.result){const empty=el(this.preview,'div','zd-daily-empty');const s=el(empty,'span','zd-icon');setIcon(s,'notebook-pen');el(empty,'strong','','把零散想法，整理成记录');el(empty,'p','','梳理要点、保留疑问，提取你确认要做的下一步。');return;}
   if(!this.currentResult()){const empty=el(this.preview,'div','zd-daily-empty');el(empty,'strong','','原文或整理方式已更改');el(empty,'p','','重新整理后再确认，避免将旧结果保存到新记录。');return;}
   const tabs=el(this.preview,'div','zd-daily-tabs');button(tabs,'整理结果',tab==='result'?'is-active':'',()=>this.drawResult());button(tabs,'原始记录',tab==='original'?'is-active':'',()=>this.drawResult('original'));
   const body=el(this.preview,'div','zd-daily-result');const result=this.draft.result;
   if(tab==='original'){const p=el(body,'p','zd-daily-original',this.draft.sourceRaw);return;}
   el(body,'h3','',result.title);el(body,'h4','','记录要点');const ul=el(body,'ul');for(const p of result.points)el(ul,'li','',p);
   if(result.questions.length){el(body,'h4','','疑问与待验证');const q=el(body,'ul');for(const p of result.questions)el(q,'li','',p);}
   if(result.tasks.length){const tasks=el(body,'div','zd-daily-tasks');el(tasks,'strong','','下一步');el(tasks,'p','zd-muted','勾选后加入今日待办，计划日期可选。');result.tasks.forEach((task,i)=>{const row=el(tasks,'div','zd-daily-task');const label=el(row,'label');const check=el(label,'input');check.type='checkbox';check.checked=this.draft.selected.includes(i);check.setAttribute('aria-label','添加待办：'+task);el(label,'span','',task);check.onchange=()=>{this.draft.selected=this.draft.selected.filter(x=>x!==i);if(check.checked)this.draft.selected.push(i);this.persist();};const date=el(row,'input','zd-daily-task-date');date.type='date';date.value=this.draft.dates[i]||'';date.setAttribute('aria-label','计划日期：'+task);date.onchange=()=>{this.draft.dates[i]=date.value;this.persist();};});}
   el(body,'p','zd-daily-note','请核对 AI 整理内容；原文会完整保留。');const foot=el(this.preview,'div','zd-daily-foot');button(foot,'编辑结果','zd-link',()=>this.editResult());button(foot,'保存到每日记录','zd-primary',()=>this.save(true),'check');
  }
  editResult(){const view=this;class Edit extends Modal{onOpen(){this.modalEl.addClass('zd-daily-modal');el(this.contentEl,'h2','','编辑整理结果');const fields={};for(const [key,label,value]of [['title','标题',view.draft.result.title],['points','记录要点（每行一条）',view.draft.result.points.join('\n')],['questions','疑问与待验证（每行一条）',view.draft.result.questions.join('\n')],['tasks','下一步（每行一条）',view.draft.result.tasks.join('\n')]]){const lab=el(this.contentEl,'label','zd-edit-label',label),area=el(lab,'textarea','zd-edit-area');area.value=value;area.rows=key==='title'?1:3;area.setAttribute('aria-label',label);fields[key]=area;}const message=el(this.contentEl,'p');new Setting(this.contentEl).addButton(b=>b.setButtonText('完成编辑').setCta().onClick(()=>{try{const value=Object.fromEntries(Object.entries(fields).map(([k,e])=>[k,k==='title'?e.value:e.value.split('\n').map(x=>x.trim()).filter(Boolean)]));view.draft.result=core.normalizeResult(value);view.draft.selected=view.draft.result.tasks.map((_,i)=>i);view.draft.dates={};view.persist();view.drawResult();this.close();}catch(e){message.textContent=e.message;}})).addButton(b=>b.setButtonText('取消').onClick(()=>this.close()));}onClose(){this.contentEl.empty();}}new Edit(app).open();}
  async save(withResult){if(this.busy)return;if(!this.draft.raw.trim()){this.message.textContent='先输入一段记录。';return;}if(withResult&&!this.currentResult()){this.message.textContent='请重新整理当前原文。';return;}if(!this.persist())return;
   this.setBusy(true);this.aiButton.querySelector('span:last-child').textContent='正在保存…';const day=this.day,snapshot=structuredClone(this.draft);if(!withResult)snapshot.result=null;snapshot.time=snapshot.time||moment().format('HH:mm');this.draft.time=snapshot.time;
   try{const saved=await plugin.dailyServices.save(day,snapshot);try{needStore().clearDraft(day,snapshot.id);}catch{this.message.textContent='笔记已保存，但草稿未能清除；再次保存不会重复写入。';await this.loadRecords();return;}this.draft=core.freshDraft();this.draft.kind=snapshot.kind;this.input.value='';this.count.textContent='0 字';this.drawResult();this.draftStatus.textContent='笔记已保存';this.message.textContent=saved.duplicate?'此记录已保存，没有重复追加。':'已保存原文'+(withResult?'、整理结果与所选待办。':'。');await this.loadRecords();for(const desk of plugin.desks)desk.refresh();}
   catch(e){this.message.textContent='未能保存到笔记，草稿已保留。'+(e.message||'请重试。');}
   finally{this.setBusy(false);}
  }
  async loadRecords(){if(!this.records)return;const day=this.day,revision=this.revision,file=app.vault.getAbstractFileByPath(`${FOLDER}/${day}.md`);let content='';try{content=file?await fastRead(app.vault,file,{timeoutMs:3000}):'';}catch(e){if(this.closed||revision!==this.revision)return;this.records.empty();el(this.records,'p','zd-error','读取当天记录失败：'+(e?.message||'未知错误'));button(this.records,'重新读取','zd-link',()=>this.loadRecords(),'refresh-cw');return;}if(this.closed||revision!==this.revision)return;this.records.empty();const entries=[...content.matchAll(/<!-- zhixing-entry:([a-f0-9-]+) -->\n### ([^\n]+)\n([^\n]*)/g)].reverse();if(!entries.length){el(this.records,'p','zd-muted',content?'当天笔记已存在，可点击「查看原笔记」阅读完整内容。':'从一段随手记录开始，原文与整理结果会一起留下。');return;}for(const entry of entries){const row=el(this.records,'div','zd-daily-entry');const i=entry[2].indexOf(' · ');el(row,'time','',entry[2].slice(0,i));const copy=el(row,'div');button(copy,entry[2].slice(i+3).replace(/\\([\\`*_{}\[\]<>#!|])/g,'$1'),'zd-daily-entry-title',()=>this.openSource(content.slice(0,entry.index).split('\n').length));el(copy,'p','zd-muted',entry[3]);}}
 }
 plugin.registerView(TYPE,leaf=>new DailyView(leaf));
 plugin.openDaily=async(day=moment().format('YYYY-MM-DD'))=>{
  if(!core.validDay(day))throw new Error('请选择有效日期。');
  if(plugin.navigate){
   return plugin.navigate(TYPE,async leaf=>{
    if(leaf.view.busy&&leaf.view.day!==day)throw new Error('正在处理当前记录，请完成后切换日期。');
    await leaf.view.setState({day});
   });
  }
  if(plugin.openingDaily)await plugin.openingDaily;const operation=(async()=>{let leaf=plugin.getWorkbenchLeaf?plugin.getWorkbenchLeaf(TYPE):(app.workspace.getLeavesOfType(TYPE)[0]||app.workspace.getLeaf('tab'));if(leaf.view?.getViewType?.()!==TYPE)await leaf.setViewState({type:TYPE,active:true});await app.workspace.revealLeaf(leaf);if(leaf.isDeferred)await leaf.loadIfDeferred();if(leaf.view.busy&&leaf.view.day!==day)throw new Error('正在处理当前记录，请完成后切换日期。');await leaf.view.setState({day});app.workspace.setActiveLeaf(leaf,{focus:true});return leaf;})();plugin.openingDaily=operation;try{return await operation;}finally{if(plugin.openingDaily===operation)plugin.openingDaily=null;}
 };
 plugin.addCommand({id:'configure-daily-ai',name:'配置每日记录 AI',callback:()=>plugin.openAISettings()});
 plugin.registerEvent(app.vault.on('modify',file=>{if(file.path.startsWith(FOLDER+'/'))for(const leaf of app.workspace.getLeavesOfType(TYPE))leaf.view.loadRecords?.()?.catch(()=>{});}));
};
