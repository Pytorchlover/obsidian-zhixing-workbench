'use strict';
const {ItemView,Modal,Notice,Setting,setIcon}=require('obsidian');
const {renderNav}=require('./sidebar-nav');
const {createGpuMonitor,ALLOWED_INTERVALS}=require('./gpu-monitor');
const {createBookmarksService,CATEGORIES,ENVS}=require('./bookmarks');

const GPU_VIEW_TYPE='zhixing-gpu-monitor';
const NAV_VIEW_TYPE='zhixing-bookmarks';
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

function copyText(text,label='已复制到剪贴板'){
 try{
  require('electron').clipboard.writeText(String(text));
  new Notice(label);
 }catch{
  navigator.clipboard?.writeText(String(text));
  new Notice(label);
 }
}

function formatGiB(mb){
 return (Number(mb||0)/1024).toFixed(1)+' GiB';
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

function renderTrendSvg(container,history){
 container.empty();
 const svgNS='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(svgNS,'svg');
 svg.setAttribute('viewBox','0 0 360 124');
 svg.setAttribute('class','zd-gpu-trend-svg');
 for(const [y,label] of [[12,'100%'],[60,'50%'],[108,'0%']]){
  const line=document.createElementNS(svgNS,'line');
  line.setAttribute('x1','34');line.setAttribute('y1',String(y));
  line.setAttribute('x2','352');line.setAttribute('y2',String(y));
  line.setAttribute('class','zd-gpu-grid-line');
  svg.appendChild(line);
  const txt=document.createElementNS(svgNS,'text');
  txt.setAttribute('x','28');txt.setAttribute('y',String(y+4));
  txt.setAttribute('text-anchor','end');
  txt.setAttribute('class','zd-gpu-axis-label');
  txt.textContent=label;
  svg.appendChild(txt);
 }
 const samples=Array.isArray(history)&&history.length?history:[];
 if(samples.length){
  const pts=samples.slice(-60);
  const xFor=i=>pts.length===1?193:34+Math.round((i/(pts.length-1))*318);
  const yFor=pct=>108-Math.round((Math.max(0,Math.min(100,Number(pct)||0))/100)*96);
  const memCoords=pts.map((s,i)=>`${xFor(i)},${yFor(s.mem_pct)}`);
  const utilCoords=pts.map((s,i)=>`${xFor(i)},${yFor(s.util_gpu)}`);
  const area=document.createElementNS(svgNS,'path');
  area.setAttribute('class','zd-gpu-mem-area');
  area.setAttribute('d',`M ${xFor(0)},108 L ${memCoords.join(' L ')} L ${xFor(pts.length-1)},108 Z`);
  svg.appendChild(area);
  const utilLine=document.createElementNS(svgNS,'path');
  utilLine.setAttribute('class','zd-gpu-util-line');
  utilLine.setAttribute('d','M '+utilCoords.join(' L '));
  svg.appendChild(utilLine);
  const memLine=document.createElementNS(svgNS,'path');
  memLine.setAttribute('class','zd-gpu-mem-line');
  memLine.setAttribute('d','M '+memCoords.join(' L '));
  svg.appendChild(memLine);
 }
 container.appendChild(svg);
}

class GpuMonitorView extends ItemView{
 constructor(leaf,plugin){
  super(leaf);
  this.plugin=plugin;
  this.filter='all';
  this.hostFilter='all';
  this.showOtherHosts=false;
  this.selectedGpu=null;
 }
 getViewType(){return GPU_VIEW_TYPE;}
 getDisplayText(){return '算力监控';}
 getIcon(){return 'cpu';}
 async onOpen(){
  this.contentEl.empty();
  this.contentEl.addClass('zd-view');
  this.unsubscribe=this.plugin.gpuMonitor.subscribe(()=>this.drawBody());
  this.plugin.gpuMonitor.start();
  this.renderShell();
 }
 async onClose(){
  this.unsubscribe?.();
  this.unsubscribe=null;
  this.plugin.gpuMonitor.stop();
  this.contentEl.removeClass('zd-view');
 }
 renderShell(){
  this.contentEl.empty();
  this.root=el(this.contentEl,'div','zd zd-gpu-view');
  buildSidebar(this.root,this.plugin,'gpu');
  this.main=el(this.root,'main','zd-main');
  const top=el(this.main,'div','zd-top');
  const crumb=el(top,'nav','zd-crumb');
  btn(crumb,'工作台','zd-link',()=>this.plugin.openDesk(),'house');
  el(crumb,'span','','/');
  el(crumb,'span','','算力监控');
  this.statusPill=el(top,'div','zd-gpu-status-pill');

  const head=el(this.main,'header','zd-heading');
  const intro=el(head,'div');
  el(intro,'h1','','GPU 算力监控');
  el(intro,'p','zd-date','本机直连 ~/.ssh/config 各台算力服务器，实时查看显存、温度与占用进程。');
  const controls=el(head,'div','zd-gpu-head-actions');

  this.intervalSelect=el(controls,'select','zd-sort');
  this.intervalSelect.setAttribute('aria-label','刷新间隔');
  for(const sec of ALLOWED_INTERVALS){
   const opt=el(this.intervalSelect,'option','',`${sec} 秒刷新`);
   opt.value=String(sec);
  }
  const pauseOpt=el(this.intervalSelect,'option','','暂停轮询');
  pauseOpt.value='paused';
  const snap=this.plugin.gpuMonitor.getSnapshot();
  this.intervalSelect.value=snap.paused?'paused':String(snap.interval_sec);
  this.intervalSelect.onchange=()=>{
   if(this.intervalSelect.value==='paused')this.plugin.gpuMonitor.setConfig({isPaused:true});
   else this.plugin.gpuMonitor.setConfig({isPaused:false,interval:Number(this.intervalSelect.value)});
  };

  this.refreshBtn=btn(controls,'立即刷新','zd-secondary',()=>this.plugin.gpuMonitor.pollActive(),'refresh-cw');
  this.rescanBtn=btn(controls,'扫描全部 SSH','zd-secondary',()=>this.plugin.gpuMonitor.rescan(),'radar');
  this.otherBtn=btn(controls,'其他主机','zd-secondary',()=>{this.showOtherHosts=!this.showOtherHosts;this.drawBody();},'server');

  this.summaryBox=el(this.main,'section','zd-gpu-summary-strip');
  const filterRow=el(this.main,'div','zd-filters zd-gpu-filters');
  this.filterBtns=[];
  for(const [id,label] of [['all','全部 GPU'],['ready','真·空闲 (≥16G 且 <20%)'],['free24','显存 ≥24G'],['high85','高负载 (≥85%)']]){
   const b=btn(filterRow,label,'',()=>{this.filter=id;this.drawBody();});
   this.filterBtns.push([id,b]);
  }
  this.bodyWrap=el(this.main,'div','zd-gpu-workspace');
  this.drawBody();
 }

 matchesGpuFilter(gpu){
  if(this.filter==='ready')return gpu.mem_free_mb>=16384&&gpu.util_gpu<20;
  if(this.filter==='free24')return gpu.mem_free_mb>=24576;
  if(this.filter==='high85')return gpu.mem_pct>=85||gpu.util_gpu>=85;
  return true;
 }

 drawBody(){
  if(!this.bodyWrap?.isConnected)return;
  const snap=this.plugin.gpuMonitor.getSnapshot();
  const sum=snap.summary;
  this.statusPill.textContent=snap.scanning?'正在扫描全部 SSH 主机…':snap.polling?`正在刷新 · ${snap.updated_at}`:snap.paused?`已暂停 · ${snap.updated_at}`:`在线 · 更新于 ${snap.updated_at}`;
  this.refreshBtn.disabled=snap.scanning||snap.polling;
  this.rescanBtn.disabled=snap.scanning;
  this.otherBtn.querySelector('span:last-child').textContent=`其他主机 · ${snap.other_hosts.length}`;
  this.otherBtn.classList.toggle('is-active',this.showOtherHosts);

  for(const [id,b] of this.filterBtns){
   b.classList.toggle('is-active',this.filter===id);
   b.setAttribute('aria-pressed',String(this.filter===id));
  }

  this.summaryBox.empty();
  const cards=[
   ['集群显存',`${formatGiB(sum.used_vram_mb)} / ${formatGiB(sum.total_vram_mb)}`,`占用 ${sum.vram_pct}%`,sum.vram_pct],
   ['在线规模',`${sum.online_nodes} 节点 · ${sum.total_gpus} 张卡`,`共扫描 ${snap.total_ssh_hosts} 台 SSH 配置`,null],
   ['可用空闲卡',`真·空闲 ${sum.ready_gpus} 张`,`显存 ≥24G 共 ${sum.free_24g_gpus} 张`,null],
   ['算力与温度',`平均算力 ${sum.avg_util}%`,`峰值温度 ${sum.max_temp_c}°C`,null]
  ];
  for(const [label,val,sub,barPct] of cards){
   const cell=el(this.summaryBox,'div','zd-panel zd-gpu-summary-card');
   el(cell,'span','zd-muted',label);
   el(cell,'strong','zd-gpu-summary-val',val);
   el(cell,'span','zd-muted',sub);
   if(barPct!==null){
    const track=el(cell,'div','zd-gpu-bar-track');
    const fill=el(track,'div','zd-gpu-bar-fill');
    fill.style.width=`${Math.min(100,Math.max(0,barPct))}%`;
   }
  }

  this.bodyWrap.empty();
  if(this.showOtherHosts){
   const drawer=el(this.bodyWrap,'section','zd-panel zd-gpu-other-panel');
   const dh=el(drawer,'div','zd-section-head');
   el(dh,'h2','',`未纳入 GPU 监控的 SSH 主机 (${snap.other_hosts.length})`);
   const fbar=el(dh,'div','zd-filters');
   for(const [st,lbl] of [['all','全部'],['no_gpu','无 GPU'],['duplicate','重复别名'],['offline','离线/认证失败']]){
    btn(fbar,lbl,this.hostFilter===st?'is-active':'',()=>{this.hostFilter=st;this.drawBody();});
   }
   const list=el(drawer,'div','zd-gpu-other-list');
   const filtered=snap.other_hosts.filter(h=>this.hostFilter==='all'||h.status===this.hostFilter);
   if(!filtered.length){
    el(list,'p','zd-muted','当前筛选下没有主机记录。');
   }else{
    for(const h of filtered){
     const row=el(list,'div','zd-gpu-other-row');
     const left=el(row,'div');
     el(left,'strong','',h.alias);
     if(h.hostname)el(left,'span','zd-muted',` (${h.hostname})`);
     const badge=el(row,'span','zd-paper-badge',({no_gpu:'无 GPU',duplicate:'重复别名',offline:'离线'})[h.status]||h.status);
     if(h.status==='offline')badge.addClass('is-error');
     el(row,'span','zd-muted zd-gpu-other-reason',h.reason||'');
     btn(row,'复制 ssh','zd-link',()=>copyText(`ssh ${h.alias}`,`已复制: ssh ${h.alias}`),'terminal');
    }
   }
  }

  const grid=el(this.bodyWrap,'div',this.selectedGpu?'zd-gpu-split':'zd-gpu-full');
  const nodesCol=el(grid,'div','zd-gpu-nodes');

  if(snap.scanning&&!snap.nodes.length){
   const empty=el(nodesCol,'div','zd-panel zd-empty');
   el(empty,'strong','','正在并发探测 ~/.ssh/config 中的算力主机…');
   el(empty,'p','','首次建立 SSH ControlMaster 连接通常需要 1–3 秒。');
   return;
  }

  const visibleNodes=snap.nodes.map(node=>({
   ...node,
   visibleGpus:node.gpus.filter(g=>this.matchesGpuFilter(g))
  })).filter(node=>node.visibleGpus.length>0);

  if(!visibleNodes.length){
   const empty=el(nodesCol,'div','zd-panel zd-empty');
   el(empty,'strong','',snap.nodes.length?'没有符合当前筛选条件的 GPU':'暂未探测到在线的 GPU 服务器');
   el(empty,'p','',snap.nodes.length?'可切换上方显存筛选条件查看全部机器。':'请检查本机网络、Tailscale 或在「其他主机」中查看失败原因。');
   if(this.filter!=='all')btn(empty,'清除筛选','zd-secondary',()=>{this.filter='all';this.drawBody();});
   return;
  }

  for(const node of visibleNodes){
   const card=el(nodesCol,'section','zd-panel zd-gpu-node-card');
   const head=el(card,'div','zd-gpu-node-head');
   const titleBox=el(head,'div','zd-gpu-node-title');
   el(titleBox,'h2','',node.alias);
   if(node.hostname&&node.hostname!==node.alias)el(titleBox,'span','zd-muted',node.hostname);
   el(titleBox,'span','zd-paper-badge',node.status==='online'?`${node.latency_ms}ms · ${node.gpu_count} 卡`:`离线 · ${node.error||''}`);
   const headRight=el(head,'div','zd-gpu-node-actions');
   el(headRight,'span','zd-muted',`${formatGiB(node.used_vram_mb)} / ${formatGiB(node.total_vram_mb)}`);
   btn(headRight,`ssh ${node.alias}`,'zd-secondary',()=>copyText(`ssh ${node.alias}`,`已复制: ssh ${node.alias}`),'terminal');

   const gpuList=el(card,'div','zd-gpu-rows');
   for(const gpu of node.visibleGpus){
    const isSelected=this.selectedGpu?.alias===node.alias&&this.selectedGpu?.index===gpu.index;
    const isReady=gpu.mem_free_mb>=16384&&gpu.util_gpu<20;
    const row=el(gpuList,'div','zd-gpu-row'+(isSelected?' is-selected':''));
    row.onclick=()=>{
     this.selectedGpu=isSelected?null:{alias:node.alias,index:gpu.index};
     this.drawBody();
    };
    const meta=el(row,'div','zd-gpu-row-meta');
    el(meta,'strong','',`#${gpu.index} ${gpu.short_name}`);
    el(meta,'span',isReady?'zd-gpu-tag-ready':'zd-muted',isReady?`空闲可用 · 剩 ${formatGiB(gpu.mem_free_mb)}`:`剩 ${formatGiB(gpu.mem_free_mb)}`);

    const barCol=el(row,'div','zd-gpu-row-bar');
    const barLabel=el(barCol,'div','zd-gpu-bar-labels');
    el(barLabel,'span','',`显存 ${formatGiB(gpu.mem_used_mb)} / ${formatGiB(gpu.mem_total_mb)} (${gpu.mem_pct}%)`);
    el(barLabel,'span','',`算力 ${gpu.util_gpu}% · ${gpu.temp_c}°C${gpu.power_draw_w?` · ${Math.round(gpu.power_draw_w)}W`:''}`);
    const track=el(barCol,'div','zd-gpu-bar-track');
    const fill=el(track,'div','zd-gpu-bar-fill'+(gpu.mem_pct>=85?' is-high':isReady?' is-ready':''));
    fill.style.width=`${Math.min(100,Math.max(0,gpu.mem_pct))}%`;

    const procCol=el(row,'div','zd-gpu-row-procs');
    if(!gpu.processes.length){
     el(procCol,'span','zd-muted','无计算进程');
    }else{
     for(const p of gpu.processes.slice(0,2)){
      el(procCol,'span','zd-gpu-proc-pill',`${p.user} · ${p.name} (${formatGiB(p.mem_mb)})`);
     }
     if(gpu.processes.length>2)el(procCol,'span','zd-muted',`+${gpu.processes.length-2}`);
    }
   }
  }

  if(this.selectedGpu){
   const targetNode=snap.nodes.find(n=>n.alias===this.selectedGpu.alias);
   const targetGpu=targetNode?.gpus.find(g=>g.index===this.selectedGpu.index);
   if(!targetNode||!targetGpu){
    this.selectedGpu=null;
    return;
   }
   this.renderDetailPane(grid,targetNode,targetGpu);
  }
 }

 renderDetailPane(grid,node,gpu){
  const pane=el(grid,'aside','zd-panel zd-gpu-detail');
  const head=el(pane,'div','zd-section-head');
  const title=el(head,'div');
  el(title,'span','zd-muted',`${node.alias} (${node.hostname})`);
  el(title,'h2','',`GPU #${gpu.index} · ${gpu.short_name}`);
  btn(head,'关闭','zd-link',()=>{this.selectedGpu=null;this.drawBody();},'x');

  const actions=el(pane,'div','zd-gpu-detail-actions');
  btn(actions,`ssh ${node.alias}`,'zd-secondary',()=>copyText(`ssh ${node.alias}`,`已复制: ssh ${node.alias}`),'terminal');
  btn(actions,`CUDA_VISIBLE_DEVICES=${gpu.index}`,'zd-secondary',()=>copyText(`CUDA_VISIBLE_DEVICES=${gpu.index}`,`已复制: CUDA_VISIBLE_DEVICES=${gpu.index}`),'copy');

  const metrics=el(pane,'div','zd-gpu-detail-metrics');
  for(const [k,v,s] of [
   ['已用显存',formatGiB(gpu.mem_used_mb),`${gpu.mem_pct}%`],
   ['可用显存',formatGiB(gpu.mem_free_mb),`总计 ${formatGiB(gpu.mem_total_mb)}`],
   ['GPU 算力',`${gpu.util_gpu}%`,`显存带宽 ${gpu.util_mem}%`],
   ['温度 / 功耗',`${gpu.temp_c}°C`,gpu.power_draw_w?`${gpu.power_draw_w} / ${gpu.power_limit_w||'-'} W`:'功耗 N/A']
  ]){
   const box=el(metrics,'div','zd-gpu-metric-box');
   el(box,'span','zd-muted',k);
   el(box,'strong','',v);
   el(box,'span','zd-muted',s);
  }

  const chartSec=el(pane,'div','zd-gpu-chart-sec');
  const ch=el(chartSec,'div','zd-section-head');
  el(ch,'strong','',`近期趋势 (${gpu.history?.length||0} 次采样)`);
  el(ch,'span','zd-muted','实线: 显存% · 虚线: 算力%');
  const svgBox=el(chartSec,'div','zd-gpu-chart-box');
  renderTrendSvg(svgBox,gpu.history||[]);

  const procSec=el(pane,'div','zd-gpu-proc-sec');
  el(procSec,'strong','',`占用进程 (${gpu.processes.length})`);
  if(!gpu.processes.length){
   el(procSec,'p','zd-muted','当前无计算进程。');
  }else{
   for(const p of gpu.processes){
    const item=el(procSec,'div','zd-gpu-proc-row');
    const top=el(item,'div','zd-gpu-proc-row-top');
    el(top,'strong','',`${p.user} · PID ${p.pid}`);
    el(top,'span','zd-paper-badge',formatGiB(p.mem_mb));
    el(item,'code','zd-gpu-proc-cmd',p.command);
   }
  }
 }
}

class BookmarksModal extends Modal{
 constructor(app,service,item=null,onSaved=()=>{}){
  super(app);
  this.service=service;
  this.item=item;
  this.onSaved=onSaved;
 }
 onOpen(){
  this.modalEl.addClass('zd-daily-modal');
  el(this.contentEl,'h2','',this.item?'编辑导航与凭据':'新增常用网址 / 平台凭据');
  el(this.contentEl,'p','zd-muted','网址、名称与账号存入知识库常用导航清单；登录密码/Token 使用 macOS 系统级 safeStorage 加密保存在本机知识库外，不会随 iCloud 明文同步。');
  const form=el(this.contentEl,'form','zd-recommend-form');
  const field=(label,tag='input',placeholder='')=>{
   const l=el(form,'label','zd-recommend-field',label);
   const input=el(l,tag);
   if(placeholder)input.placeholder=placeholder;
   input.setAttribute('aria-label',label);
   return input;
  };
  const title=field('名称 *','input','如：无界开元人类行为数据平台 / arXiv Robotics');
  title.value=this.item?.title||'';
  title.required=true;

  const url=field('网址 (URL) *','input','https://...');
  url.value=this.item?.url||'';
  url.required=true;

  const cat=field('分类','select');
  for(const c of CATEGORIES){const o=el(cat,'option','',c);o.value=c;}
  cat.value=CATEGORIES.includes(this.item?.category)?this.item.category:'公司平台';

  const env=field('环境标签（可选）','select');
  for(const e of ENVS){const o=el(env,'option','',e||'无（通用书签）');o.value=e;}
  env.value=this.item?.env||'';

  const username=field('登录账号（可选）','input','如：admin / 用户名 / 邮箱');
  username.value=this.item?.username||'';

  const password=field('登录密码 / Token（本机加密存储，可选）','input',this.item?.hasSecret?'已加密保存，留空保持原密码，输入新内容则更新':'无需凭据可留空');
  password.type='password';
  password.autocomplete='new-password';

  const note=field('备注说明','textarea','简短说明用途、内网端口或 Tailscale 备用地址…');
  note.rows=2;
  note.value=this.item?.note||'';

  const pinned=field('置顶到工作台首页「常用直达」');
  pinned.type='checkbox';
  pinned.checked=this.item?Boolean(this.item.pinned):true;

  const clearPwd=this.item?.hasSecret?field('清除本机已保存的密码'):null;
  if(clearPwd)clearPwd.type='checkbox';

  const err=el(form,'p','zd-error');
  const foot=el(form,'div','zd-knowledge-actions');
  const save=el(foot,'button','zd-btn zd-primary','保存');
  save.type='submit';
  btn(foot,'取消','zd-secondary',()=>this.close());

  form.onsubmit=async e=>{
   e.preventDefault();
   save.disabled=true;
   err.textContent='';
   try{
    const pwdArg=clearPwd?.checked?'':(password.value.trim()?password.value.trim():undefined);
    await this.service.upsert({
     id:this.item?.id,
     title:title.value,
     url:url.value,
     category:cat.value,
     env:env.value,
     username:username.value,
     note:note.value,
     pinned:pinned.checked,
     hasSecret:this.item?.hasSecret
    },{password:pwdArg});
    this.onSaved();
    this.close();
   }catch(ex){
    err.textContent=ex.message;
   }finally{
    save.disabled=false;
   }
  };
 }
 onClose(){this.contentEl.empty();}
}

class BookmarksView extends ItemView{
 constructor(leaf,plugin){
  super(leaf);
  this.plugin=plugin;
  this.query='';
  this.category='all';
  this.revealed=new Set();
  this.serial=0;
 }
 getViewType(){return NAV_VIEW_TYPE;}
 getDisplayText(){return '常用导航与凭据';}
 getIcon(){return 'compass';}
 async onOpen(){
  this.closed=false;
  this.contentEl.empty();
  this.contentEl.addClass('zd-view');
  this.unsubscribe=this.plugin.bookmarksService.subscribe(()=>void this.render());
  void this.render();
 }
 async onClose(){
  this.closed=true;
  this.serial++;
  this.unsubscribe?.();
  this.unsubscribe=null;
  this.revealed.clear();
  this.contentEl.removeClass('zd-view');
 }
 async render(){
  const request=++this.serial;
  this.contentEl.empty();
  this.root=el(this.contentEl,'div','zd zd-library zd-bookmarks-view');
  buildSidebar(this.root,this.plugin,'bookmarks');
  const main=el(this.root,'main','zd-main');
  const top=el(main,'div','zd-top');
  const crumb=el(top,'nav','zd-crumb');
  btn(crumb,'工作台','zd-link',()=>this.plugin.openDesk(),'house');
  el(crumb,'span','','/');
  el(crumb,'span','','常用导航与凭据');
  btn(top,'查看 JSON 源文件','zd-search',()=>this.plugin.openNote(this.plugin.bookmarksService.BOOKMARKS_PATH,undefined,true),'file-code');

  const head=el(main,'header','zd-heading');
  const intro=el(head,'div');
  el(intro,'h1','','常用导航与平台凭据');
  el(intro,'p','zd-date','合并常用网站书签与公司平台账号；密码使用本机系统级加密存储，一键复制直达。');
  btn(head,'新增网址 / 平台','zd-primary',()=>new BookmarksModal(this.app,this.plugin.bookmarksService,null,()=>this.render()).open(),'plus');

  const loading=el(main,'p','zd-muted','正在读取常用导航…');
  let items=[];
  try{
   items=await this.plugin.bookmarksService.loadAll();
  }catch(e){
   if(this.closed||request!==this.serial)return;
   loading.remove();
   const err=el(main,'div','zd-panel zd-empty');
   el(err,'strong','','读取常用导航失败');
   el(err,'p','zd-error',e?.message||'未知错误');
   btn(err,'重新读取','zd-secondary',()=>this.render(),'refresh-cw');
   return;
  }
  if(this.closed||request!==this.serial)return;
  loading.remove();

  const tools=el(main,'div','zd-directory-tools');
  const label=el(tools,'label','zd-library-search');
  const ico=el(label,'span','zd-icon');setIcon(ico,'search');
  const search=el(label,'input');
  search.type='search';
  search.placeholder='搜索网站名称、网址、账号或备注…';
  search.value=this.query;

  const filters=el(main,'div','zd-filters');
  const categories=['all',...new Set(items.map(x=>x.category))];
  const filterBtns=[];
  for(const c of categories){
   const count=c==='all'?items.length:items.filter(x=>x.category===c).length;
   const b=btn(filters,`${c==='all'?'全部':c} · ${count}`,'',()=>{this.category=c;drawList();});
   filterBtns.push([c,b]);
  }

  const listWrap=el(main,'div','zd-bookmarks-body');
  const drawList=()=>{
   for(const [c,b] of filterBtns){
    b.classList.toggle('is-active',this.category===c);
    b.setAttribute('aria-pressed',String(this.category===c));
   }
   const q=this.query.trim().toLowerCase();
   const matched=items.filter(item=>(this.category==='all'||item.category===this.category)&&(!q||[item.title,item.url,item.category,item.env,item.username,item.note].join(' ').toLowerCase().includes(q)));
   listWrap.empty();
   if(!matched.length){
    const empty=el(listWrap,'div','zd-panel zd-empty');
    el(empty,'strong','','没有匹配的导航或平台凭据');
    el(empty,'p','','试试其他关键词，或点击右上角新增常用网址。');
    return;
   }
   const pinned=matched.filter(x=>x.pinned);
   const others=matched.filter(x=>!x.pinned);
   for(const [sectionTitle,group] of [['置顶常用',pinned],['全部导航与平台',others]]){
    if(!group.length)continue;
    el(listWrap,'h2','zd-bookmarks-section-title',`${sectionTitle} (${group.length})`);
    const grid=el(listWrap,'div','zd-bookmarks-grid');
    for(const item of group){
     const card=el(grid,'article','zd-panel zd-bookmark-card');
     const cardTop=el(card,'div','zd-bookmark-card-top');
     const badges=el(cardTop,'div','zd-bookmark-badges');
     el(badges,'span','zd-paper-badge',item.category);
     if(item.env)el(badges,'span','zd-paper-badge zd-env-badge',item.env);
     const pinBtn=btn(cardTop,item.pinned?'已置顶':'置顶','zd-link',async()=>{await this.plugin.bookmarksService.togglePin(item.id);},'pin');
     if(item.pinned)pinBtn.addClass('is-active');

     const titleLink=el(card,'a','zd-bookmark-title',item.title);
     titleLink.href=item.url;
     titleLink.target='_blank';
     titleLink.rel='noopener noreferrer';
     el(card,'p','zd-muted zd-bookmark-url',item.url);
     if(item.note)el(card,'p','zd-bookmark-note',item.note);

     if(item.username||item.hasSecret){
      const credBox=el(card,'div','zd-bookmark-cred');
      if(item.username){
       const uRow=el(credBox,'div','zd-bookmark-cred-row');
       el(uRow,'span','zd-muted','账号:');
       el(uRow,'code','',item.username);
       btn(uRow,'复制账号','zd-link',()=>copyText(item.username,`已复制账号: ${item.username}`),'copy');
      }
      if(item.hasSecret){
       const pRow=el(credBox,'div','zd-bookmark-cred-row');
       el(pRow,'span','zd-muted','密码:');
       const isShown=this.revealed.has(item.id);
       const pwd=this.plugin.bookmarksService.getPassword(item.id);
       el(pRow,'code','',isShown?(pwd||'未在本机配置'):'••••••••');
       btn(pRow,isShown?'隐藏':'显示','zd-link',()=>{
        if(isShown)this.revealed.delete(item.id);
        else this.revealed.add(item.id);
        drawList();
       },isShown?'eye-off':'eye');
       btn(pRow,'复制密码','zd-link',()=>{
        const secret=this.plugin.bookmarksService.getPassword(item.id);
        if(!secret){new Notice('本机尚未配置该平台密码，请点击「编辑」补充。');return;}
        copyText(secret,`已复制 ${item.title} 的密码`);
       },'key');
      }
     }

     const foot=el(card,'div','zd-bookmark-actions');
     btn(foot,'打开网页','zd-secondary',()=>window.open(item.url,'_blank','noopener,noreferrer'),'external-link');
     btn(foot,'复制链接','zd-link',()=>copyText(item.url,'已复制网址链接'),'link');
     btn(foot,'编辑','zd-link',()=>new BookmarksModal(this.app,this.plugin.bookmarksService,item,()=>this.render()).open(),'pencil');
     btn(foot,'删除','zd-link',async()=>{await this.plugin.bookmarksService.remove(item.id);new Notice('已删除导航项');},'trash-2');
    }
   }
  };
  search.oninput=()=>{this.query=search.value;drawList();};
  drawList();
 }
}

module.exports=function installHub(plugin){
 const app=plugin.app;
 plugin.gpuMonitor=createGpuMonitor();
 plugin.bookmarksService=createBookmarksService(plugin);

 // Preload non-secret bookmarks metadata on layout ready; secrets remain strictly in local safeStorage
 app.workspace.onLayoutReady(async()=>{
  try{
   await plugin.bookmarksService.loadAll();
  }catch{}
 });

 plugin.registerView(GPU_VIEW_TYPE,leaf=>new GpuMonitorView(leaf,plugin));
 plugin.registerView(NAV_VIEW_TYPE,leaf=>new BookmarksView(leaf,plugin));
 plugin.register(()=>plugin.gpuMonitor.dispose());

 plugin.openGpuMonitor=async()=>{
  if(plugin.navigate)return plugin.navigate(GPU_VIEW_TYPE);
  let leaf=plugin.getWorkbenchLeaf?plugin.getWorkbenchLeaf(GPU_VIEW_TYPE):(app.workspace.getLeavesOfType(GPU_VIEW_TYPE)[0]||app.workspace.getLeaf('tab'));
  if(leaf.view?.getViewType?.()!==GPU_VIEW_TYPE)await leaf.setViewState({type:GPU_VIEW_TYPE,active:true});
  if(leaf.isDeferred)await leaf.loadIfDeferred();
  await app.workspace.revealLeaf(leaf);
  app.workspace.setActiveLeaf(leaf,{focus:true});
  return leaf;
 };

 plugin.openBookmarks=async()=>{
  if(plugin.navigate)return plugin.navigate(NAV_VIEW_TYPE);
  let leaf=plugin.getWorkbenchLeaf?plugin.getWorkbenchLeaf(NAV_VIEW_TYPE):(app.workspace.getLeavesOfType(NAV_VIEW_TYPE)[0]||app.workspace.getLeaf('tab'));
  if(leaf.view?.getViewType?.()!==NAV_VIEW_TYPE)await leaf.setViewState({type:NAV_VIEW_TYPE,active:true});
  if(leaf.isDeferred)await leaf.loadIfDeferred();
  await app.workspace.revealLeaf(leaf);
  app.workspace.setActiveLeaf(leaf,{focus:true});
  return leaf;
 };

 plugin.addCommand({id:'open-gpu-monitor',name:'打开 GPU 算力监控',callback:()=>plugin.openGpuMonitor()});
 plugin.addCommand({id:'open-bookmarks',name:'打开常用导航与凭据',callback:()=>plugin.openBookmarks()});
};
