'use strict';
const {ROOT,line,arxivId}=require('./paper-core');

const CLAUDIAN_PLUGIN_ID='realclaudian';
const CLAUDIAN_API_VERSION=1;

const VERSION_LABELS=Object.freeze({
 pdf:'原文',
 bilingual:'中英对照',
 zh:'中文'
});

const PRESETS=Object.freeze([
 {
  id:'ingest',
  label:'总结入库',
  description:'按 vault 根目录 AGENTS.md 的 ingest 流程写 wiki 卡片并更新 wiki/index.md、wiki/log.md'
 },
 {
  id:'compare',
  label:'与已有知识对比',
  description:'检索库内已有相关卡片，对比核心方法、结论与知识图谱定位'
 },
 {
  id:'ask',
  label:'自由提问',
  description:'围绕当前论文或选中原文输入一句话提问'
 }
]);

function extractYearFromText(value){
 const match=String(value||'').match(/\b(19|20)\d{2}\b/);
 return match?match[0]:'';
}

function extractPaperYear(paper){
 if(!paper||typeof paper!=='object')return '';
 const direct=extractYearFromText(paper.year)||extractYearFromText(paper.arxiv?.published)||extractYearFromText(paper.zotero?.fields?.date);
 if(direct)return direct;
 const id=paper.arxiv?.id||arxivId(paper.source);
 if(!id)return '';
 const modern=String(id).match(/^(\d{2})(0[1-9]|1[0-2])\.\d{4,5}/);
 if(modern){
  const yy=Number(modern[1]);
  if(yy>=7)return '20'+modern[1];
 }
 const legacy=String(id).match(/\/(\d{2})(0[1-9]|1[0-2])\d{3}/);
 if(legacy){
  const yy=Number(legacy[1]);
  return (yy>=91?'19':'20')+legacy[1];
 }
 return '';
}

function normalizeVaultPath(value){
 return String(value||'').trim().replace(/^\/+/,'');
}

function resolvePaperSource(paper){
 const src=line(paper?.source);
 if(src)return src;
 const id=line(paper?.arxiv?.id);
 if(id)return 'https://arxiv.org/abs/'+id;
 return '本地 PDF';
}

function resolvePaperPaths(paper,{mode='pdf'}={}){
 const id=line(paper?.id);
 const notePath=id?`${ROOT}/${id}/阅读笔记.md`:'';
 const paperJsonPath=id?`${ROOT}/${id}/paper.json`:'';
 const pdfPath=normalizeVaultPath(paper?.pdfPath);
 let translatedPdfPath='';
 if(mode==='bilingual'&&paper?.layoutPdf?.dualPath)translatedPdfPath=normalizeVaultPath(paper.layoutPdf.dualPath);
 else if(mode==='zh'&&paper?.layoutPdf?.monoPath)translatedPdfPath=normalizeVaultPath(paper.layoutPdf.monoPath);
 return {notePath,paperJsonPath,pdfPath,translatedPdfPath};
}

function formatQuote(text){
 return String(text||'').trim().slice(0,6000).split(/\r?\n/).map(l=>'> '+l).join('\n');
}

function buildAgentPrompt({paper,action='ingest',question='',mode='pdf',page=1,selection=null,noteExists}={}){
 if(!paper||typeof paper!=='object')throw new Error('缺少论文信息。');
 const preset=PRESETS.find(p=>p.id===action);
 if(!preset)throw new Error('不支持的 Agent 动作。');
 const trimmedQuestion=String(question||'').trim();
 if(action==='ask'&&!trimmedQuestion)throw new Error('请输入要交给 Agent 的问题。');

 const titleZh=line(paper.summary?.titleZh);
 const titleEn=line(paper.title);
 const title=titleZh&&titleEn&&titleZh!==titleEn?`${titleZh}（${titleEn}）`:(titleZh||titleEn||'未命名论文');
 const authors=line(paper.authors);
 const year=extractPaperYear(paper);
 const source=resolvePaperSource(paper);
 const versionMode=VERSION_LABELS[mode]?mode:'pdf';
 const versionLabel=VERSION_LABELS[versionMode];
 const totalPages=Array.isArray(paper.pages)&&paper.pages.length?paper.pages.length:null;
 const currentPage=Number.isInteger(page)&&page>=1?(totalPages?Math.min(page,totalPages):page):1;
 const paths=resolvePaperPaths(paper,{mode:versionMode});

 const lines=['## 论文上下文'];
 lines.push(`- 论文标题：${title}`);
 if(authors&&year)lines.push(`- 作者 / 年份：${authors}（${year}）`);
 else if(authors)lines.push(`- 作者：${authors}`);
 else if(year)lines.push(`- 年份：${year}`);
 lines.push(`- 来源：${source}`);
 if(paths.notePath){
  if(noteExists===false)lines.push(`- 笔记路径：\`${paths.notePath}\`（尚未生成；结构化提取文本见 \`${paths.paperJsonPath}\`）`);
  else lines.push(`- 笔记路径：\`${paths.notePath}\``);
 }
 if(paths.pdfPath)lines.push(`- PDF 路径：\`${paths.pdfPath}\``);
 if(paths.translatedPdfPath)lines.push(`- 当前译文 PDF 路径：\`${paths.translatedPdfPath}\``);
 lines.push(`- 当前版本：${versionLabel}`);
 lines.push(`- 当前页码：第 ${currentPage} 页${totalPages?` / 共 ${totalPages} 页`:''}`);

 const selectedText=typeof selection?.text==='string'?selection.text.trim():'';
 if(selectedText){
  const selPage=Number.isInteger(selection.page)&&selection.page>=1?selection.page:currentPage;
  const selMode=VERSION_LABELS[selection.mode]?selection.mode:versionMode;
  lines.push('');
  lines.push(`### 选中原文（${VERSION_LABELS[selMode]} · 第 ${selPage} 页）`);
  lines.push(formatQuote(selectedText));
 }

 lines.push('');
 lines.push(`## 任务要求（${preset.label}）`);
 if(action==='ingest'){
  lines.push('请按 vault 根目录 `AGENTS.md` 的 `ingest` 流程整理这篇论文并入库：结合论文 PDF 与已有笔记，在 `wiki/` 对应主题目录下撰写或更新知识卡片（包含规范 frontmatter、研究问题、核心方法、主要实验结论、局限与来源，明确区分事实、推断与个人判断），补充与相关概念页及 MOC 的 wikilink，并同步更新 `wiki/index.md` 与 `wiki/log.md`（追加 `ingest` 条目）。注意不要修改 `raw/` 下的原始文件。');
  if(selectedText)lines.push('请特别结合上面引用的选中原文片段进行提炼。');
 }else if(action==='compare'){
  lines.push('请先检索 `wiki/index.md` 及相关 MOC 与已有知识卡片，将这篇论文与库内已有相关工作进行对比分析：梳理在问题设定、核心方法、表征/数据、实验结论与局限上的异同，说明这篇论文在现有知识图谱中的位置与增量价值，并列出引用的依据文件。');
  if(selectedText)lines.push('请重点结合上面引用的选中原文片段展开对比。');
 }else{
  lines.push(`请围绕上述论文上下文${selectedText?'与选中原文':''}回答以下问题：`);
  lines.push('');
  lines.push(trimmedQuestion);
 }

 return lines.join('\n');
}

function isClaudianPermissionError(err){
 const msg=String(err?.message||err||'');
 return /not allowed|allow.*plugin|plugin\s*api|claudian settings|允许其他插件/i.test(msg);
}

function formatClaudianError(err){
 if(isClaudianPermissionError(err)){
  return 'Claudian 未开启外部插件操作权限，提示词已复制到剪贴板。请在 Claudian 设置 → 通用 → 高级 中开启「允许其他插件通过 Plugin API 操作」，或直接粘贴发送。';
 }
 const detail=String(err?.message||err||'未知错误').trim();
 return `发送到 Claudian 失败（${detail}），提示词已复制到剪贴板，请直接粘贴发送。`;
}

function revealClaudianPanel(app){
 const leaves=[];
 try{
  app?.workspace?.iterateAllLeaves?.(leaf=>{
   const type=leaf?.getViewState?.()?.type;
   if(typeof type==='string'&&/claudian/i.test(type))leaves.push(leaf);
  });
 }catch{}
 if(leaves.length){
  const shown=leaves.find(leaf=>leaf?.view?.containerEl?.isShown?.());
  const target=shown||leaves[0];
  try{Promise.resolve(app?.workspace?.revealLeaf?.(target)).catch(()=>{});return true;}catch{}
 }
 try{
  return !!app?.commands?.executeCommandById?.('realclaudian:open-view');
 }catch{
  return false;
 }
}

async function copyTextToClipboard(text){
 try{
  const {clipboard}=require('electron');
  if(clipboard?.writeText){clipboard.writeText(text);return true;}
 }catch{}
 if(typeof navigator!=='undefined'&&navigator.clipboard?.writeText){
  await navigator.clipboard.writeText(text);
  return true;
 }
 throw new Error('无法写入剪贴板');
}

function getClaudianPlugin(app){
 return app?.plugins?.getPlugin?.(CLAUDIAN_PLUGIN_ID)||null;
}

function getClaudianApi(app){
 const api=getClaudianPlugin(app)?.api;
 if(api?.version!==CLAUDIAN_API_VERSION||typeof api.send!=='function'||typeof api.read!=='function')return null;
 return api;
}

async function listClaudianSessions(app,{limit=25}={}){
 const api=getClaudianApi(app);
 if(!api)return {available:false,activeId:null,sessions:[]};
 let activeId=null;
 try{
  const id=api.getActiveSessionId?.();
  if(typeof id==='string'&&id.trim())activeId=id.trim();
 }catch{}
 let sessions=[];
 if(typeof api.listSessions==='function'){
  try{
   const listed=await api.listSessions({limit});
   if(Array.isArray(listed?.sessions))sessions=listed.sessions;
  }catch{}
 }
 return {available:true,activeId,sessions};
}

async function resolveClaudianSessionId(app,preferredSessionId=''){
 const {available,activeId,sessions}=await listClaudianSessions(app,{limit:50});
 if(!available)return null;
 const pref=String(preferredSessionId||'').trim();
 if(pref&&sessions.some(s=>s?.sessionId===pref))return pref;
 if(activeId)return activeId;
 if(sessions.length&&sessions[0]?.sessionId)return sessions[0].sessionId;
 return null;
}

function buildClaudianChatPrompt({paper={},mode='pdf',page=1,selection=null,question='',includeFullContext=true}={}){
 const title=line(paper.title||'未命名论文');
 const titleZh=line(paper.summary?.titleZh||paper.titleZh||'');
 const source=resolvePaperSource(paper);
 const paths=resolvePaperPaths(paper,{mode});
 const versionLabel=VERSION_LABELS[mode]||VERSION_LABELS.pdf;
 const currentPage=Math.max(1,Number(page)||1);
 const cleanQuestion=String(question||'').trim();
 const quoteText=selection?.text?formatQuote(selection.text):'';
 const quotePage=Math.max(1,Number(selection?.page)||currentPage);

 if(!includeFullContext){
  const lines=[`[论文阅读器 · 《${title}》 · 第 ${currentPage} 页]`];
  if(quoteText){
   lines.push(`> 选中原文（第 ${quotePage} 页）：`,quoteText,'');
  }
  lines.push(cleanQuestion);
  return lines.join('\n');
 }

 const lines=[
  '【论文阅读器上下文】',
  `- 论文标题：${title}${titleZh&&titleZh!==title?`（${titleZh}）`:''}`,
  `- 来源：${source}`,
  `- 当前浏览：第 ${currentPage} 页（${versionLabel}）`
 ];
 if(paths.pdfPath)lines.push(`- 原始 PDF：${paths.pdfPath}`);
 if(paths.paperJsonPath)lines.push(`- 提取文本 JSON：${paths.paperJsonPath}`);
 if(paths.notePath)lines.push(`- 阅读笔记：${paths.notePath}`);
 if(quoteText){
  lines.push('',`【选中原文（第 ${quotePage} 页）】`,quoteText);
 }
 lines.push(
  '',
  '请直接围绕上述论文回答用户问题（可直接联网查项目主页/GitHub/开源协议，或检索/写入本库知识笔记，回答尽量结构清晰）：',
  cleanQuestion
 );
 return lines.join('\n');
}

async function openClaudianSession(app,sessionId,{focus=true}={}){
 const api=getClaudianApi(app);
 if(api&&sessionId&&typeof api.openSession==='function'){
  try{
   await api.openSession(sessionId,{focus});
   return true;
  }catch{}
 }
 return revealClaudianPanel(app);
}

async function streamClaudianChat({app,sessionId='',prompt,signal,timeoutMs=600000,onProgress=()=>{},onInteraction=()=>{}}={}){
 const api=getClaudianApi(app);
 if(!api)throw new Error('未检测到已启用的 Claudian 插件（或 Plugin API v1 不可用）。');
 const targetId=await resolveClaudianSessionId(app,sessionId);
 if(!targetId)throw new Error('Claudian 当前没有可用会话，请先在右侧 Claudian 面板新建并发送一条消息。');
 if(signal?.aborted){
  const err=new Error('已停止回答。');err.name='AbortError';throw err;
 }

 const workspace=app?.workspace;
 const textBlocks=new Map();
 const activeTools=new Map();
 const pendingInteractions=new Set();
 let currentText='';
 let settled=false;
 let remainingEnds=1;
 let sendAccepted=false;
 let finishResolve,finishReject;
 const donePromise=new Promise((resolve,reject)=>{finishResolve=resolve;finishReject=reject;});

 const emitText=()=>{
  currentText=[...textBlocks.values()].filter(Boolean).join('\n\n');
  return currentText;
 };

 const refs=[];
 const addListener=(name,handler)=>{
  if(typeof workspace?.on==='function'){
   const ref=workspace.on(name,handler);
   refs.push(ref);
  }
 };
 const cleanup=()=>{
  for(const ref of refs){
   try{workspace?.offref?.(ref);}catch{}
  }
  refs.length=0;
  signal?.removeEventListener?.('abort',onAbort);
  clearTimeout(timer);
 };

 const onAbort=()=>{
  if(settled)return;
  settled=true;
  cleanup();
  try{void Promise.resolve(api.send(targetId,{mode:'interrupt'})).catch(()=>{});}catch{}
  const err=new Error('已停止回答。');
  err.name='AbortError';
  err.partial=currentText;
  finishReject(err);
 };
 signal?.addEventListener?.('abort',onAbort,{once:true});

 const timer=setTimeout(()=>{
  if(settled)return;
  settled=true;
  cleanup();
  const err=new Error('Claudian 响应超时，请在右侧 Claudian 面板查看执行进度。');
  err.partial=currentText;
  finishReject(err);
 },timeoutMs);

 addListener('claudian:turn-progress',payload=>{
  if(settled||!sendAccepted||payload?.sessionId!==targetId)return;
  if(remainingEnds>1)return; // Still finishing a prior queued turn.
  if(payload.kind==='text'){
   const key=`${payload.messageId||'m'}:${payload.blockIndex??0}`;
   textBlocks.set(key,String(payload.text||''));
   onProgress({text:emitText(),activity:'',tools:[...activeTools.values()]});
  }else if(payload.kind==='thinking'){
   onProgress({text:currentText,activity:'Claudian 正在思考…',tools:[...activeTools.values()]});
  }else if(payload.kind==='tool'){
   const name=String(payload.toolName||'工具');
   const st=String(payload.status||'running');
   if(payload.toolId)activeTools.set(payload.toolId,{name,status:st});
   const activity=st==='completed'||st==='done'
    ?`已完成：${name}，正在整理回答…`
    :st==='error'
     ?`工具调用异常：${name}`
     :`正在调用工具：${name}…`;
   onProgress({text:currentText,activity,tools:[...activeTools.values()]});
  }
 });

 addListener('claudian:interaction-requested',payload=>{
  if(settled||payload?.sessionId!==targetId)return;
  pendingInteractions.add(payload.interactionId||'pending');
  onInteraction({pending:true,count:pendingInteractions.size,sessionId:targetId});
 });

 addListener('claudian:interaction-settled',payload=>{
  if(settled||payload?.sessionId!==targetId)return;
  pendingInteractions.delete(payload.interactionId||'pending');
  onInteraction({pending:pendingInteractions.size>0,count:pendingInteractions.size,sessionId:targetId});
 });

 addListener('claudian:turn-ended',payload=>{
  if(settled||!sendAccepted||payload?.sessionId!==targetId)return;
  if(remainingEnds>1){
   remainingEnds-=1;
   textBlocks.clear();
   activeTools.clear();
   currentText='';
   onProgress({text:'',activity:'排队完成，Claudian 开始处理当前问题…',tools:[]});
   return;
  }
  settled=true;
  cleanup();
  finishResolve();
 });

 try{
  const listed=typeof api.listSessions==='function'?await api.listSessions({limit:50}):null;
  const match=listed?.sessions?.find?.(s=>s?.sessionId===targetId);
  const wasRunning=match?.status==='running';
  if(wasRunning)remainingEnds=2;
  onProgress({text:'',activity:wasRunning?'Claudian 上一轮运行中，已排队发送…':'已发送给 Claudian，等待响应…',tools:[]});
  sendAccepted=true;
  const sendOutcome=await api.send(targetId,wasRunning?{text:prompt,mode:'queue'}:{text:prompt});
  if(sendOutcome==='queued'&&remainingEnds<2)remainingEnds=2;
  if(typeof api.getPendingInteractions==='function'){
   try{
    const existing=api.getPendingInteractions(targetId)||[];
    if(existing.length){
     for(const item of existing)pendingInteractions.add(item.id||item.interactionId||'pending');
     onInteraction({pending:true,count:pendingInteractions.size,sessionId:targetId});
    }
   }catch{}
  }
 }catch(err){
  if(!settled){
   settled=true;
   cleanup();
  }
  throw new Error(formatClaudianError(err));
 }

 await donePromise;

 let finalText='';
 try{
  const readOut=await api.read(targetId);
  if(typeof readOut==='string')finalText=readOut.trim();
 }catch{}
 const text=(finalText&&finalText!=='(no reply)')?finalText:(currentText||finalText);
 if(!text||text==='(no reply)'){
  throw new Error('Claudian 未返回文本内容，请在右侧 Claudian 面板查看详情。');
 }
 if(text==='(interrupted)'){
  const err=new Error('Claudian 本轮对话已中断。');
  err.name='AbortError';
  err.partial=currentText;
  throw err;
 }
 return {text,sessionId:targetId,status:'complete'};
}

async function sendToClaudian(app,prompt,options={}){
 const writeClipboard=options.writeClipboard||copyTextToClipboard;
 const notify=options.notify||(()=>{});
 const sleep=options.sleep||(ms=>new Promise(resolve=>setTimeout(resolve,ms)));
 const pollAttempts=Number.isInteger(options.pollAttempts)?options.pollAttempts:8;
 const pollIntervalMs=Number.isInteger(options.pollIntervalMs)?options.pollIntervalMs:60;

 const fallback=async(reason,{openPanel=true}={})=>{
  let copied=false;
  try{
   await writeClipboard(prompt);
   copied=true;
  }catch{}
  let panelOpened=false;
  if(openPanel)panelOpened=revealClaudianPanel(app);
  const message=copied?reason:reason.replace(/，?提示词已复制到剪贴板/,'，且复制到剪贴板失败');
  notify(message,8000);
  return {ok:false,fallback:true,reason:message,copied,panelOpened};
 };

 const plugin=getClaudianPlugin(app);
 if(!plugin){
  return fallback('未检测到已启用的 Claudian 插件，提示词已复制到剪贴板。',{openPanel:false});
 }

 // Fetch fresh on each call; never cache plugin.api across invocations.
 const api=plugin.api;
 if(api?.version!==CLAUDIAN_API_VERSION||typeof api.getActiveSessionId!=='function'||typeof api.send!=='function'){
  return fallback('Claudian Plugin API 不可用或版本不兼容（需要 v1），提示词已复制到剪贴板，请直接粘贴发送。',{openPanel:true});
 }

 const readActiveSessionId=()=>{
  try{
   const id=api.getActiveSessionId();
   return typeof id==='string'&&id.trim()?id.trim():null;
  }catch{
   return null;
  }
 };

 let sessionId=readActiveSessionId();
 if(!sessionId&&options.fallbackToRecentSession){
  sessionId=await resolveClaudianSessionId(app,options.preferredSessionId||'');
 }
 if(!sessionId){
  let executedNewTab=false;
  try{executedNewTab=!!app?.commands?.executeCommandById?.('realclaudian:new-tab');}catch{}
  if(!executedNewTab)revealClaudianPanel(app);
  for(let i=0;i<pollAttempts&&!sessionId;i++){
   await sleep(pollIntervalMs);
   sessionId=readActiveSessionId();
  }
  if(!sessionId&&!executedNewTab){
   let secondNewTab=false;
   try{secondNewTab=!!app?.commands?.executeCommandById?.('realclaudian:new-tab');}catch{}
   if(secondNewTab){
    for(let i=0;i<pollAttempts&&!sessionId;i++){
     await sleep(pollIntervalMs);
     sessionId=readActiveSessionId();
    }
   }
  }
 }

 if(!sessionId){
  return fallback('Claudian 当前没有活动会话，提示词已复制到剪贴板，请直接粘贴到 Claudian 发送。',{openPanel:true});
 }

 let sessionStatus=null;
 if(typeof api.listSessions==='function'){
  try{
   const listed=await api.listSessions({limit:50});
   const match=listed?.sessions?.find?.(s=>s?.sessionId===sessionId);
   if(match?.status)sessionStatus=match.status;
  }catch{}
 }

 const wasRunning=sessionStatus==='running';
 const payload=wasRunning?{text:prompt,mode:'queue'}:{text:prompt};
 let status;
 try{
  status=await api.send(sessionId,payload);
 }catch(err){
  return fallback(formatClaudianError(err),{openPanel:true});
 }

 try{
  if(typeof api.openSession==='function')await api.openSession(sessionId,{focus:true});
  else revealClaudianPanel(app);
 }catch{
  revealClaudianPanel(app);
 }

 const queued=wasRunning||status==='queued';
 const message=queued
  ?'Claudian 当前会话正在运行，已排队发送。'
  :status==='uncertain'
   ?'已提交给 Claudian，请在右侧面板确认状态。'
   :'已发送到 Claudian。';
 notify(message,5000);
 return {ok:true,fallback:false,sessionId,status,queued};
}

 module.exports={
 CLAUDIAN_PLUGIN_ID,
 CLAUDIAN_API_VERSION,
 VERSION_LABELS,
 PRESETS,
 extractPaperYear,
 resolvePaperSource,
 resolvePaperPaths,
 buildAgentPrompt,
 buildClaudianChatPrompt,
 getClaudianApi,
 listClaudianSessions,
 resolveClaudianSessionId,
 openClaudianSession,
 streamClaudianChat,
 isClaudianPermissionError,
 formatClaudianError,
 revealClaudianPanel,
 copyTextToClipboard,
 sendToClaudian
};
