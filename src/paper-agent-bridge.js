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
 isClaudianPermissionError,
 formatClaudianError,
 revealClaudianPanel,
 copyTextToClipboard,
 sendToClaudian
};
