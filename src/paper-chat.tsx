import React, {createContext,useCallback,useContext,useEffect,useMemo,useState,useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {AssistantRuntimeProvider,useLocalRuntime,ExportedMessageRepository,ThreadPrimitive,MessagePrimitive,ComposerPrimitive,ActionBarPrimitive,BranchPickerPrimitive,useAuiState} from '@assistant-ui/react';
import {MarkdownTextPrimitive} from '@assistant-ui/react-markdown';
import {remarkPlugins,rehypePlugins,preprocessMarkdown,MarkdownTable} from './paper-markdown';
const {createStore}=require('./paper-threads');
const {modelAdapter,captureContext}=require('./paper-chat-adapter');
const {blocks}=require('./paper-core');
const {listClaudianSessions,openClaudianSession}=require('./paper-agent-bridge');
const {resolveVaultFileHref}=require('./projects-core');

const ChatContext=createContext<any>(null);
const useChat=()=>useContext(ChatContext);

function Text(){
 const {preview,app,openLink}=useChat();
 const refs=useAuiState(s=>s.message.metadata.custom.refs) as string[]|undefined;
 const valid=useMemo(()=>new Set(refs||[]),[refs]);
 return <MarkdownTextPrimitive
  remarkPlugins={remarkPlugins}
  rehypePlugins={rehypePlugins}
  preprocess={text=>preprocessMarkdown(text).replace(/\[(p[0-9]+s[0-9]+)\]/g,(match,id)=>valid.has(id)?`[${match}](#zd-ref-${id})`:match)}
  components={{
   table:MarkdownTable,
   a:({href,children})=>{
    if(href?.startsWith('#zd-ref-')){
     return <button className="zd-aui-citation" onClick={()=>preview([href.slice(8)])}>{children}</button>;
    }
    if(href&&/^file:\/\//i.test(href)&&app&&openLink){
     const base=app.vault?.adapter?.getBasePath?.()||'';
     const resolved=resolveVaultFileHref(href,base);
     if(resolved&&resolved.path.endsWith('.md')){
      return <button type="button" className="zd-aui-citation" onClick={()=>openLink(resolved.path,resolved.line)}>{children}</button>;
     }
    }
    return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
   }
  }}
 />;
}

function Message(){
 const {paper,preview,app}=useChat();
 const role=useAuiState(s=>s.message.role),status=useAuiState(s=>s.message.status),custom=useAuiState(s=>s.message.metadata.custom) as any;
 const refs=(custom?.refs||[]).filter((id:string)=>blocks(paper).some((b:any)=>b.id===id));
 const isClaudian=custom?.engine==='claudian';
 const roleLabel=role==='user'?'我':(isClaudian?'Claudian Agent':'论文助手');
 return <MessagePrimitive.Root className={'zd-aui-message '+role}>
  <div className="zd-aui-role">{roleLabel}</div>
  {role==='user'&&custom?.selection&&<blockquote className="zd-aui-quote">第 {custom.selection.page} 页 · {custom.selection.text}</blockquote>}
  <div className="zd-aui-markdown"><MessagePrimitive.Parts components={{Text}} /></div>
  {status?.type==='running'&&<span className="zd-aui-generating" role="status">{custom?.activity||(isClaudian?'Claudian 正在处理…':'正在回答…')}</span>}
  {status?.type==='running'&&custom?.needsApproval&&app&&<div className="zd-aui-approval"><button type="button" className="zd-aui-agent" onClick={()=>openClaudianSession(app,custom.sessionId,{focus:true})}>前往 Claudian 确认操作 ↗</button></div>}
  {refs.length>0&&<button className="zd-aui-evidence" onClick={()=>preview(refs)}>查看原文依据 · {new Set(refs.map((id:string)=>id.match(/^p([0-9]+)/)?.[1])).size} 页 ↗</button>}
  {custom?.insufficient&&<p className="zd-aui-hint">未附有效引用，请结合论文核对。</p>}
  {status?.type==='incomplete'&&<p className="zd-aui-error" role="status">{status.reason==='cancelled'?'已停止，已生成的内容会保留。':custom?.error||'回答未完成，可以重试。'}</p>}
  {role==='assistant'&&<ActionBarPrimitive.Root className="zd-aui-actions"><ActionBarPrimitive.Copy title="复制回答">复制</ActionBarPrimitive.Copy><ActionBarPrimitive.Reload title="重新生成回答">重试</ActionBarPrimitive.Reload><BranchPickerPrimitive.Root className="zd-aui-branches" hideWhenSingleBranch><BranchPickerPrimitive.Previous aria-label="上一版回答">‹</BranchPickerPrimitive.Previous><BranchPickerPrimitive.Number/> / <BranchPickerPrimitive.Count/><BranchPickerPrimitive.Next aria-label="下一版回答">›</BranchPickerPrimitive.Next></BranchPickerPrimitive.Root></ActionBarPrimitive.Root>}
 </MessagePrimitive.Root>;
}

function Conversation({thread,store,bridge,refresh}:any){
 const [saveError,setSaveError]=useState('');
 const context:any=useSyncExternalStore(bridge.subscribe,bridge.snapshot);
 const isClaudian=context.engine==='claudian';
 const adapter=useMemo(()=>modelAdapter({
  app:bridge.app||null,
  svc:bridge.svc,
  paper:bridge.paper,
  context:bridge.context,
  onBusy:bridge.busy,
  onSubmitted:bridge.consumeSelection,
  onSessionUsed:(sid:string)=>bridge.setClaudianSession(sid),
  initial:thread.repository.messages
 }),[bridge]);
 const history=useMemo(()=>({scopeId:bridge.paper.id+'/'+thread.id,
  load:async()=>{const t=await store.get(thread.id);return ExportedMessageRepository.fromBranchableArray(t.repository.messages.map((item:any)=>({...item,message:{...item.message,createdAt:new Date(item.message.createdAt)}})),{headId:t.repository.headId});},
  append:async(item:any)=>{try{await store.append(thread.id,item);setSaveError('');refresh();}catch(e:any){setSaveError('对话未保存：'+e.message);throw e;}},
  update:async(item:any)=>{try{await store.append(thread.id,item);setSaveError('');}catch(e:any){setSaveError('对话未保存：'+e.message);}}
 }),[thread.id,store,bridge,refresh]);
 const runtime=useLocalRuntime(adapter,{adapters:{history}});
 const running=useSyncExternalStore(runtime.thread.subscribe,()=>runtime.thread.getState().isRunning);

 useEffect(()=>{
  const composer=runtime.thread.composer;
  composer.setText(thread.draft||'');
  bridge.runtime=runtime;
  const unregister=runtime.registerModelContextProvider({getModelContext:()=>({unstable_composerMetadata:captureContext(bridge.context)})});
  let previous=composer.getState().text,head:string|null|undefined;
  const unsubscribe=composer.subscribe(()=>{const text=composer.getState().text;if(text===previous)return;previous=text;bridge.queue(()=>store.draft(thread.id,text)).catch((e:any)=>setSaveError('草稿未保存：'+e.message));});
  const stop=runtime.thread.subscribe(()=>{const state=runtime.thread.getState();if(!state.isLoading&&!state.isRunning){const id=state.messages.at(-1)?.id||null;if(head!==id){head=id;bridge.queue(()=>store.head(thread.id,id)).catch((e:any)=>setSaveError('会话未保存：'+e.message));}}});
  return()=>{unregister();unsubscribe();stop();runtime.thread.cancelRun();if(bridge.runtime===runtime)bridge.runtime=null;};
 },[runtime,thread.id,bridge,store]);

 return <AssistantRuntimeProvider runtime={runtime}><ThreadPrimitive.Root className="zd-aui-thread">
  <ThreadPrimitive.Viewport className="zd-aui-viewport" autoScroll aria-label="论文对话记录">
   <ThreadPrimitive.Empty><div className="zd-aui-empty">
    <span>✦</span>
    <h3>{isClaudian?'直接和 Claudian 聊这篇论文':'从一个问题开始'}</h3>
    <p>{isClaudian?'自动携带论文路径与 PDF 选区，支持联网查主页/GitHub 协议、检索并写入知识库。':'选中文字解释、翻译，或围绕整篇论文提问。'}</p>
    <div className="zd-aui-quick-prompts">
     <button onClick={()=>bridge.send('这篇论文最重要的贡献和方法核心是什么？请结合原文简明说明。')}>这篇论文的核心贡献是什么？ ↗</button>
     {isClaudian&&<button onClick={()=>bridge.send('请联网检查这篇论文的项目主页和 GitHub 仓库，确认开源代码与模型权重的 LICENSE 是否允许商用。')}>查项目主页和开源协议，能否商用？ ↗</button>}
     {isClaudian&&<button onClick={()=>bridge.send('请按 vault 根目录 AGENTS.md 的 ingest 流程，把这篇论文总结成 wiki 卡片并更新 wiki/index.md 和 wiki/log.md。')}>总结并按规范入库到 Wiki ↗</button>}
    </div>
   </div></ThreadPrimitive.Empty>
   <ThreadPrimitive.Messages components={{UserMessage:Message,AssistantMessage:Message}} />
  </ThreadPrimitive.Viewport>
  <ComposerPrimitive.Root className="zd-aui-composer">
   {context.selection&&<div className="zd-aui-selection"><div>已引用 · 第 {context.selection.page} 页<button type="button" aria-label="取消引用" onClick={()=>bridge.setSelection(null)}>×</button></div><blockquote>{context.selection.text}</blockquote></div>}
   {!isClaudian&&<label className="zd-aui-scope">回答范围 <select aria-label="回答范围" value={context.scope} disabled={running} onChange={e=>bridge.setScope(e.target.value)}><option value="paper">整篇论文</option><option value="selection" disabled={!context.selection}>选区与附近段落</option></select></label>}
   <ComposerPrimitive.Input className="zd-paper-question" aria-label="论文问题" placeholder={isClaudian?'直接向 Claudian 提问（支持联网查主页、LICENSE、读写笔记）…':'想了解这一段，还是整篇论文？'} maxLength={4000} submitMode="ctrlEnter" rows={2} autoFocus={false}/>
   {(saveError||bridge.notice)&&<p className="zd-aui-error" role="alert">{saveError||bridge.notice}</p>}
   <div className="zd-aui-composer-foot"><span>⌘ / Ctrl + Enter</span>{running?<ComposerPrimitive.Cancel className="zd-primary">停止回答 ■</ComposerPrimitive.Cancel>:<ComposerPrimitive.Send className="zd-primary">{isClaudian?'发给 Claudian ↑':'发送 ↑'}</ComposerPrimitive.Send>}</div>
  </ComposerPrimitive.Root>
 </ThreadPrimitive.Root></AssistantRuntimeProvider>;
}

function Chat({store,bridge,initial}:any){
 const [state,setState]=useState(initial),[active,setActive]=useState(initial.activeId),[pending,setPending]=useState(false),[error,setError]=useState('');
 const [claudianInfo,setClaudianInfo]=useState<any>({available:true,activeId:null,sessions:[],loaded:false});
 const refresh=useCallback(()=>{store.list().then(setState).catch((e:any)=>setError(e.message));},[store]);
 const thread=state.threads.find((t:any)=>t.id===active)||state.threads[0];
 const context:any=useSyncExternalStore(bridge.subscribe,bridge.snapshot);
 const isClaudian=context.engine==='claudian';

 const loadClaudian=useCallback(async()=>{
  if(!bridge.app){setClaudianInfo({available:false,activeId:null,sessions:[],loaded:true});return;}
  const info=await listClaudianSessions(bridge.app,{limit:25});
  setClaudianInfo({...info,loaded:true});
  if(info.available){
   const cur=bridge.context.claudianSessionId;
   if(!cur||!info.sessions.some((s:any)=>s.sessionId===cur)){
    const next=info.activeId||info.sessions[0]?.sessionId||'';
    if(next)bridge.setClaudianSession(next);
   }
  }
 },[bridge]);

 useEffect(()=>{
  if(isClaudian)void loadClaudian();
 },[isClaudian,loadClaudian]);

 const change=async(id?:string)=>{if(bridge.isBusy||pending)return;setPending(true);try{await bridge.flush();const next=id||await store.create();await store.activate(next);const updated=await store.list();bridge.setSelection(null);setState(updated);setActive(next);setError('');}catch(e:any){setError(e.message);}finally{setPending(false);}};

 return <ChatContext.Provider value={bridge}>
  <header className="zd-paper-chat-heading">
   <div>
    <h2>与论文对话</h2>
    <span className="zd-aui-local">{isClaudian?'Claudian Agent · 联网与知识库':'MiniMax 极速 · 仅当前论文'}</span>
   </div>
   <div className="zd-aui-head-actions">
    {bridge.app&&<div className="zd-aui-engine-switch" role="radiogroup" aria-label="选择对话引擎">
     <button type="button" role="radio" aria-checked={isClaudian} className={isClaudian?'is-active':''} disabled={context.busy} onClick={()=>bridge.setEngine('claudian')}>Claudian</button>
     <button type="button" role="radio" aria-checked={!isClaudian} className={!isClaudian?'is-active':''} disabled={context.busy} onClick={()=>bridge.setEngine('fast')}>极速</button>
    </div>}
    <button className="zd-aui-new" disabled={context.busy||pending} onClick={()=>change()} title="新建本地对话记录" aria-label="新建会话">＋</button>
   </div>
  </header>

  {isClaudian&&bridge.app&&<div className="zd-aui-claudian-bar">
   {claudianInfo.loaded&&!claudianInfo.available
    ?<span className="zd-aui-error">未检测到 Claudian API，可切到「极速」模式。</span>
    :claudianInfo.loaded&&!claudianInfo.sessions.length
     ?<span className="zd-aui-claudian-hint">请先在右侧 Claudian 发一条消息以建立会话。<button type="button" className="zd-aui-mini-link" onClick={()=>openClaudianSession(bridge.app,'',{focus:true})}>打开 Claudian ↗</button></span>
     :<>
      <select className="zd-aui-claudian-select" aria-label="选择 Claudian 会话" disabled={context.busy} value={context.claudianSessionId||''} onChange={e=>bridge.setClaudianSession(e.target.value)}>
       {claudianInfo.sessions.map((s:any)=><option key={s.sessionId} value={s.sessionId}>{`[${s.provider||'agent'}] ${(s.title||'未命名会话').slice(0,26)}`}</option>)}
      </select>
      <button type="button" className="zd-aui-mini-btn" disabled={context.busy} title="刷新 Claudian 会话列表" aria-label="刷新会话" onClick={()=>void loadClaudian()}>↻</button>
      <button type="button" className="zd-aui-mini-btn" title="在右侧 Claudian 面板中打开当前会话" onClick={()=>openClaudianSession(bridge.app,context.claudianSessionId,{focus:true})}>打开 ↗</button>
      {bridge.onHandOff&&<button type="button" className="zd-aui-mini-btn" data-paper-agent-trigger="chat" title="使用预设模板发送给 Claudian" onClick={()=>bridge.onHandOff()}>模板</button>}
     </>}
  </div>}

  <div className="zd-aui-sessions">
   <select value={active} aria-label="切换论文会话" disabled={context.busy||pending} onChange={e=>change(e.target.value)}>
    {state.threads.map((t:any)=><option key={t.id} value={t.id}>{t.title}</option>)}
   </select>
   <button disabled={context.busy||pending} title="重命名会话" aria-label="重命名会话" onClick={()=>bridge.rename(thread,async(title:string)=>{await store.rename(active,title);refresh();})}>✎</button>
   <span>{state.threads.length} 个记录</span>
  </div>

  {error&&<p role="alert" className="zd-aui-error">{error}</p>}
  <Conversation key={bridge.paper.id+'/'+thread.id} thread={thread} store={store} bridge={bridge} refresh={refresh}/>
 </ChatContext.Provider>;
}

export function mountPaperChat(host:HTMLElement,options:any){
 const root=createRoot(host),listeners=new Set<()=>void>();
 const defaultEngine=options.app?'claudian':'fast';
 let snapshot:any={
  selection:options.selection||null,
  scope:options.selection?'selection':'paper',
  engine:options.engine||defaultEngine,
  claudianSessionId:options.claudianSessionId||'',
  busy:false
 };
 let serial=Promise.resolve();
 const emit=()=>{snapshot={...snapshot};listeners.forEach(fn=>fn());};
 const bridge:any={
  ...options,
  context:{
   selection:snapshot.selection,
   scope:snapshot.scope,
   engine:snapshot.engine,
   claudianSessionId:snapshot.claudianSessionId,
   page:options.page,
   mode:options.mode||(()=>'pdf'),
   selectionRevision:0
  },
  runtime:null,isBusy:false,notice:'',
  snapshot:()=>snapshot,
  subscribe:(fn:()=>void)=>{listeners.add(fn);return()=>listeners.delete(fn);},
  queue:(fn:any)=>{serial=serial.catch(()=>{}).then(fn);return serial;},flush:()=>serial,
  setSelection:(value:any)=>{bridge.context.selectionRevision++;snapshot.selection=value?{text:value.text,page:value.page,mode:value.mode}:null;snapshot.scope=value?'selection':'paper';bridge.context.selection=snapshot.selection;bridge.context.scope=snapshot.scope;options.onSelectionChange?.(snapshot.selection);emit();},
  consumeSelection:(sent:any)=>{if(sent.selectionRevision===bridge.context.selectionRevision)bridge.setSelection(null);},
  setScope:(scope:string)=>{snapshot.scope=scope;bridge.context.scope=scope;emit();},
  setEngine:(engine:string)=>{snapshot.engine=engine;bridge.context.engine=engine;options.onEngineChange?.(engine);emit();},
  setClaudianSession:(sessionId:string)=>{snapshot.claudianSessionId=sessionId||'';bridge.context.claudianSessionId=snapshot.claudianSessionId;options.onSessionChange?.(snapshot.claudianSessionId);emit();},
  busy:(value:boolean)=>{if(disposed)return;bridge.isBusy=value;snapshot.busy=value;options.onBusy(value);emit();},
  cancel:()=>bridge.runtime?.thread.cancelRun(),
  focus:()=>host.querySelector<HTMLTextAreaElement>('textarea')?.focus(),
  send:(text:string)=>{if(!bridge.runtime||bridge.isBusy)return;bridge.runtime.thread.composer.setText(text);bridge.runtime.thread.composer.send();},
 };
 const store=createStore(options.svc,options.paper.id);
 let disposed=false;
 store.init().then((initial:any)=>{if(!disposed)root.render(<Chat store={store} bridge={bridge} initial={initial}/>);}).catch((e:any)=>{if(!disposed)root.render(<p role="alert" className="zd-aui-error">无法读取本地会话：{e.message}</p>);});
 return {setSelection:bridge.setSelection,send:bridge.send,focus:bridge.focus,cancel:bridge.cancel,flush:bridge.flush,dispose:()=>{disposed=true;root.unmount();listeners.clear();if(bridge.isBusy)options.onBusy(false);}};
}
