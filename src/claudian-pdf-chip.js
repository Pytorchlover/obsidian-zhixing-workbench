'use strict';
let Notice=function(){},setIcon=()=>{};
try{({Notice,setIcon}=require('obsidian'));}catch{}
const {
 getClaudianApi,
 buildClaudianChatPrompt,
 sendToClaudian,
 revealClaudianPanel
}=require('./paper-agent-bridge');

const CHIP_CLASS='zd-claudian-pdf-chip';

function isSendKeyEvent(event,requireMod=false){
 if(!event||event.key!=='Enter'||event.isComposing||event.altKey)return false;
 const mod=Boolean(event.metaKey||event.ctrlKey);
 if(requireMod)return mod&&!event.shiftKey;
 return !event.shiftKey;
}

function formatSnippet(text,maxLen=160){
 const clean=String(text||'').replace(/\s+/g,' ').trim();
 if(clean.length<=maxLen)return clean;
 return clean.slice(0,maxLen-1)+'…';
}

function createClaudianPdfChip(plugin){
 const app=plugin.app;
 let current=null; // { paper, mode, page, selection, onDismiss }
 let observer=null;
 let mountedHosts=new Set();

 function getClaudianLeaves(){
  return app.workspace.getLeavesOfType('claudian-view')||[];
 }

 function removeAllChips(){
  for(const node of document.querySelectorAll('.'+CHIP_CLASS)){
   node.remove();
  }
  mountedHosts.clear();
 }

 function clear({notifyDismiss=true}={}){
  const prev=current;
  current=null;
  removeAllChips();
  stopObserver();
  if(notifyDismiss&&prev?.onDismiss){
   try{prev.onDismiss();}catch{}
  }
 }

 function stopObserver(){
  if(observer){
   observer.disconnect();
   observer=null;
  }
 }

 function ensureObserver(){
  if(observer||!current)return;
  observer=new MutationObserver(()=>{
   if(current)renderAll();
  });
  for(const leaf of getClaudianLeaves()){
   const slot=leaf.view?.contentEl?.querySelector('.claudian-active-input-slot, .claudian-input-footer')||leaf.view?.contentEl;
   if(slot)observer.observe(slot,{childList:true,subtree:true});
  }
 }

 async function triggerQuickAction(question){
  if(!current)return;
  const snap=current;
  const prompt=buildClaudianChatPrompt({
   paper:snap.paper,
   mode:snap.mode,
   page:snap.selection?.page||snap.page,
   selection:snap.selection,
   question,
   includeFullContext:true
  });
  clear({notifyDismiss:true});
  const res=await sendToClaudian(app,prompt,{
   fallbackToRecentSession:true,
   preferredSessionId:plugin.data.paperClaudianSessionId||'',
   notify:(msg,ms)=>new Notice(msg,ms)
  });
  if(res?.sessionId&&plugin.data.paperClaudianSessionId!==res.sessionId){
   void plugin.transact(d=>{d.paperClaudianSessionId=res.sessionId;}).catch(()=>{});
  }
 }

 function buildChipEl(snap){
  const chip=document.createElement('div');
  chip.className=CHIP_CLASS;
  chip.setAttribute('role','region');
  chip.setAttribute('aria-label','已选中的论文段落引用');

  const head=document.createElement('div');
  head.className='zd-claudian-pdf-chip-head';
  chip.appendChild(head);

  const meta=document.createElement('div');
  meta.className='zd-claudian-pdf-chip-meta';
  const ico=document.createElement('span');
  ico.className='zd-claudian-pdf-chip-icon';
  setIcon(ico,'quote');
  meta.appendChild(ico);

  const label=document.createElement('span');
  label.className='zd-claudian-pdf-chip-title';
  const titleText=snap.paper.summary?.titleZh||snap.paper.title||'论文';
  const shortTitle=titleText.length>22?titleText.slice(0,22)+'…':titleText;
  const pageNum=snap.selection?.page||snap.page||1;
  label.textContent=`${shortTitle} · 第 ${pageNum} 页`;
  label.title=`${titleText} · 第 ${pageNum} 页`;
  meta.appendChild(label);
  head.appendChild(meta);

  const actions=document.createElement('div');
  actions.className='zd-claudian-pdf-chip-actions';
  const mkBtn=(text,cls,fn,titleTextBtn)=>{
   const b=document.createElement('button');
   b.type='button';
   b.className='zd-claudian-pdf-chip-btn '+(cls||'');
   b.textContent=text;
   if(titleTextBtn)b.title=titleTextBtn;
   b.onmousedown=e=>e.preventDefault();
   b.onclick=e=>{e.preventDefault();e.stopPropagation();void fn();};
   actions.appendChild(b);
   return b;
  };
  mkBtn('解释','',()=>triggerQuickAction('请直接解释选中的内容，说明关键概念和上下文含义。'),'让 Claudian 解释这段');
  mkBtn('翻译','',()=>triggerQuickAction('请把选中的内容准确翻译成简体中文，保留关键英文术语。'),'让 Claudian 翻译这段');
  mkBtn('×','is-close',()=>clear({notifyDismiss:true}),'取消引用');
  head.appendChild(actions);

  const quote=document.createElement('div');
  quote.className='zd-claudian-pdf-chip-quote';
  quote.textContent=formatSnippet(snap.selection?.text,180);
  quote.title=snap.selection?.text||'';
  chip.appendChild(quote);

  return chip;
 }

 function renderAll(){
  if(!current){
   removeAllChips();
   return;
  }
  const leaves=getClaudianLeaves();
  const activeWrappers=new Set();
  for(const leaf of leaves){
   const el=leaf.view?.contentEl;
   if(!el)continue;
   const wrapper=el.querySelector('.claudian-active-input-slot .claudian-input-wrapper')||el.querySelector('.claudian-input-wrapper');
   if(!wrapper)continue;
   activeWrappers.add(wrapper);
   const existing=wrapper.querySelector(':scope > .'+CHIP_CLASS);
   const key=`${current.paper?.id}:${current.selection?.page}:${current.selection?.text}`;
   if(existing&&existing.dataset.selKey===key)continue;
   existing?.remove();
   const chip=buildChipEl(current);
   chip.dataset.selKey=key;
   const inputEl=wrapper.querySelector('.claudian-input');
   if(inputEl)wrapper.insertBefore(chip,inputEl);
   else wrapper.prepend(chip);
  }
  // Remove stale chips from wrappers no longer active
  for(const node of document.querySelectorAll('.'+CHIP_CLASS)){
   if(!activeWrappers.has(node.parentElement))node.remove();
  }
  mountedHosts=activeWrappers;
 }

 function focusClaudianInput(){
  revealClaudianPanel(app);
  queueMicrotask(()=>{
   renderAll();
   const leaf=getClaudianLeaves()[0];
   const editable=leaf?.view?.contentEl?.querySelector('.claudian-active-input-slot .claudian-input .cm-content')
    ||leaf?.view?.contentEl?.querySelector('.claudian-input .cm-content')
    ||leaf?.view?.contentEl?.querySelector('.claudian-input');
   if(editable&&typeof editable.focus==='function'){
    editable.focus();
   }
  });
 }

 function readComposerText(inputEl){
  const content=inputEl.querySelector('.cm-content')||inputEl;
  return String(content.innerText||content.textContent||'').replace(/\u200b/g,'').trim();
 }

 function replaceComposerText(inputEl,nextText){
  const content=inputEl.querySelector('.cm-content')||inputEl;
  content.focus();
  const doc=content.ownerDocument;
  const sel=doc.getSelection();
  if(sel){
   const range=doc.createRange();
   range.selectNodeContents(content);
   sel.removeAllRanges();
   sel.addRange(range);
  }
  if(nextText){
   doc.execCommand('insertText',false,nextText);
  }else{
   doc.execCommand('delete',false);
  }
 }

 const onKeyDown=event=>{
  if(!current)return;
  const target=event.target;
  if(!target||typeof target.closest!=='function')return;
  const inputEl=target.closest('.claudian-input');
  if(!inputEl)return;
  const claudianRoot=inputEl.closest('[data-type="claudian-view"]');
  if(!claudianRoot)return;

  const claudianPlugin=app.plugins?.getPlugin?.('realclaudian');
  const requireMod=Boolean(claudianPlugin?.settings?.requireCommandOrControlEnterToSend);
  if(!isSendKeyEvent(event,requireMod))return;

  // Do not hijack Enter if a slash/mention dropdown menu is open.
  const openMenu=claudianRoot.querySelector('.claudian-dropdown:not(.claudian-hidden), .claudian-mention-dropdown:not(.claudian-hidden), [role="listbox"]:not(.claudian-hidden)');
  if(openMenu)return;

  const question=readComposerText(inputEl);
  if(!question)return;

  const snap=current;
  const prompt=buildClaudianChatPrompt({
   paper:snap.paper,
   mode:snap.mode,
   page:snap.selection?.page||snap.page,
   selection:snap.selection,
   question,
   includeFullContext:true
  });

  const api=getClaudianApi(app);
  let activeId=null;
  try{
   const id=api?.getActiveSessionId?.();
   if(typeof id==='string'&&id.trim())activeId=id.trim();
  }catch{}

  if(api&&activeId){
   // Active Claudian session: clear composer and deliver structured prompt via official Plugin API.
   event.preventDefault();
   event.stopImmediatePropagation();
   replaceComposerText(inputEl,'');
   clear({notifyDismiss:true});
   void sendToClaudian(app,prompt,{
    fallbackToRecentSession:false,
    notify:(msg,ms)=>new Notice(msg,ms)
   });
  }else{
   // Brand-new blank Claudian tab (no sessionId yet): replace composer text and let Claudian's native Enter submit it!
   clear({notifyDismiss:true});
   replaceComposerText(inputEl,prompt);
  }
 };

 document.addEventListener('keydown',onKeyDown,true);
 plugin.register(()=>{
  document.removeEventListener('keydown',onKeyDown,true);
  clear({notifyDismiss:false});
 });
 plugin.registerEvent(app.workspace.on('active-leaf-change',()=>{if(current)renderAll();}));
 plugin.registerEvent(app.workspace.on('layout-change',()=>{if(current)renderAll();}));

 return {
  setSelection(payload){
   if(!payload?.selection?.text){
    clear({notifyDismiss:false});
    return;
   }
   current=payload;
   renderAll();
   ensureObserver();
  },
  clear:()=>clear({notifyDismiss:false}),
  focusInput:focusClaudianInput,
  getCurrent:()=>current
 };
}

module.exports={createClaudianPdfChip,isSendKeyEvent,formatSnippet,CHIP_CLASS};
