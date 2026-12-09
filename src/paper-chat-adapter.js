'use strict';
const {
 buildClaudianChatPrompt,
 resolveClaudianSessionId,
 streamClaudianChat
}=require('./paper-agent-bridge');
const {blocks}=require('./paper-core');

const textOf=m=>typeof m.content==='string'?m.content:(m.content||[]).filter(p=>p.type==='text').map(p=>p.text).join('\n');

function extractValidRefs(text,paper){
 const valid=new Set(blocks(paper).map(b=>b.id));
 return [...new Set([...String(text||'').matchAll(/\[(p\d+s\d+)\]/g)].map(m=>m[1]).filter(id=>valid.has(id)))];
}

function modelAdapter({app=null,svc,paper,context,onBusy,onSubmitted=()=>{},onSessionUsed=()=>{},initial=[]}){
 const contexts=new Map(initial.filter(i=>i.message.role==='user').map(i=>[i.message.id,i.message.metadata?.custom||{}]));
 const primedSessions=new Set();

 return {async *run({messages,abortSignal}){
  const user=messages.at(-1),question=textOf(user);
  const fresh=!contexts.has(user.id),saved=contexts.get(user.id)||user.metadata?.custom||captureContext(context);
  contexts.set(user.id,saved);
  if(fresh)onSubmitted(saved);
  const selected=saved.selection||null,scope=selected&&saved.scope!=='paper'?'selection':'paper';
  const engine=saved.engine||(app&&context.engine==='claudian'?'claudian':'fast');

  if(engine==='claudian'&&app){
   let full='',activity='正在连接 Claudian…',needsApproval=false,usedSessionId=saved.claudianSessionId||context.claudianSessionId||'';
   let done=false,result=null,waiter=null;
   const wake=()=>{waiter?.();waiter=null;};
   onBusy(true);
   const task=(async()=>{
    const resolvedId=await resolveClaudianSessionId(app,usedSessionId);
    if(!resolvedId)throw new Error('Claudian 当前没有可用会话，请先在右侧 Claudian 面板新建并发送一条消息。');
    usedSessionId=resolvedId;
    onSessionUsed(resolvedId);
    const primeKey=`${resolvedId}::${paper.id}`;
    const includeFullContext=!primedSessions.has(primeKey);
    const prompt=buildClaudianChatPrompt({
     paper,
     mode:context.mode?.()||'pdf',
     page:saved.page??context.page(),
     selection:selected,
     question,
     includeFullContext
    });
    const out=await streamClaudianChat({
     app,
     sessionId:resolvedId,
     prompt,
     signal:abortSignal,
     onProgress:ev=>{
      if(typeof ev.text==='string')full=ev.text;
      if(typeof ev.activity==='string')activity=ev.activity;
      wake();
     },
     onInteraction:ev=>{
      needsApproval=Boolean(ev?.pending);
      if(needsApproval)activity='Claudian 需要你确认一项操作…';
      wake();
     }
    });
    primedSessions.add(primeKey);
    return {
     status:'complete',
     sessionId:out.sessionId,
     message:{text:out.text,refs:extractValidRefs(out.text,paper),insufficient:false}
    };
   })().then(value=>{result=value;},error=>{
    const cancelled=abortSignal.aborted||error?.name==='AbortError';
    result={
     status:cancelled?'cancelled':'error',
     error:error?.message||'Claudian 回答失败。',
     sessionId:usedSessionId,
     message:{text:error?.partial||full,refs:[]}
    };
   }).finally(()=>{done=true;wake();});

   try{
    yield {
     content:[{type:'text',text:''}],
     metadata:{custom:{engine:'claudian',sessionId:usedSessionId,activity,needsApproval,selection:selected,scope}}
    };
    while(!done){
     await new Promise(resolve=>{waiter=resolve;if(done)wake();});
     if(!done){
      yield {
       content:[{type:'text',text:full}],
       metadata:{custom:{engine:'claudian',sessionId:usedSessionId,activity,needsApproval,selection:selected,scope}}
      };
     }
    }
    await task;
    const answer=result.message||{text:full,refs:[]};
    yield {
     content:[{type:'text',text:answer.text||''}],
     status:result.status==='complete'
      ?{type:'complete',reason:'stop'}
      :{type:'incomplete',reason:result.status==='cancelled'?'cancelled':'error',...(result.error?{error:result.error}:{})},
     metadata:{custom:{
      engine:'claudian',
      sessionId:result.sessionId||usedSessionId,
      refs:answer.refs||[],
      selection:selected,
      scope,
      insufficient:false,
      needsApproval:false,
      activity:'',
      error:result.error||null
     }}
    };
   }finally{onBusy(false);}
   return;
  }

  // Fast local MiniMax mode (original behavior, preserved intact).
  let full='',done=false,result,waiter;
  const wake=()=>{waiter?.();waiter=null;};
  onBusy(true);
  const task=Promise.resolve().then(()=>svc.chat(paper.id,question,saved.page??context.page(),selected,{scope,signal:abortSignal,persist:false,history:messages.slice(0,-1).map(m=>({role:m.role,text:textOf(m),selection:m.metadata?.custom?.selection||contexts.get(m.id)?.selection||null,status:m.status?.type==='incomplete'?'error':'complete'})),onDelta:(_,value)=>{full=value;wake();}})).then(value=>{result=value;},error=>{result={status:abortSignal.aborted?'cancelled':'error',error:error.message,message:{text:full,refs:[]}};}).finally(()=>{done=true;wake();});
  try{
   while(!done){await new Promise(resolve=>{waiter=resolve;if(done)wake();});if(!done&&full)yield {content:[{type:'text',text:full}],metadata:{custom:{engine:'fast',selection:selected,scope}}};}
   await task;
   const answer=result.message||{text:full,refs:[]};
   yield {content:[{type:'text',text:answer.text||''}],status:result.status==='complete'?{type:'complete',reason:'stop'}:{type:'incomplete',reason:result.status==='cancelled'?'cancelled':'error',...(result.error?{error:result.error}:{})},metadata:{custom:{engine:'fast',refs:answer.refs||[],selection:selected,scope,insufficient:answer.insufficient||false,error:result.error||null}}};
  }finally{onBusy(false);}
 }};
}

function captureContext(context){
 return{
  selection:context.selection?{...context.selection}:null,
  scope:context.scope,
  page:context.page(),
  selectionRevision:context.selectionRevision,
  engine:context.engine||'fast',
  claudianSessionId:context.claudianSessionId||''
 };
}

module.exports={modelAdapter,textOf,captureContext};
