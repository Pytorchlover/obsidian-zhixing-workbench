'use strict';
const assert=require('node:assert/strict');
const {
 extractPaperYear,
 buildAgentPrompt,
 buildClaudianChatPrompt,
 resolveClaudianSessionId,
 streamClaudianChat,
 isClaudianPermissionError,
 revealClaudianPanel,
 sendToClaudian
}=require('../src/paper-agent-bridge');
const {isSendKeyEvent,formatSnippet}=require('../src/claudian-pdf-chip');

let count=0;
const test=async(name,fn)=>{await fn();count++;};

const samplePaper={
 id:'0123456789abcdef01234567',
 title:'Vision-Language-Action Models for Dexterous Manipulation',
 authors:'Alice Chen, Bob Wu',
 source:'https://arxiv.org/abs/2503.12345',
 pdfPath:'raw/assets/papers/0123456789abcdef01234567.pdf',
 pages:[{paragraphs:['p1']},{paragraphs:['p2']},{paragraphs:['p3']},{paragraphs:['p4']}],
 summary:{titleZh:'面向灵巧操作的视觉-语言-动作模型'},
 arxiv:{id:'2503.12345',published:'2025-03-14'},
 layoutPdf:{
  dualPath:'projects/个人工作台/论文库/0123456789abcdef01234567/pdf/bilingual.pdf',
  monoPath:'projects/个人工作台/论文库/0123456789abcdef01234567/pdf/zh.pdf'
 }
};

(async()=>{
 await test('ingest prompt includes metadata, vault-relative paths, version, page and ingest workflow',()=>{
  const prompt=buildAgentPrompt({paper:samplePaper,action:'ingest',mode:'pdf',page:2,noteExists:true});
  assert.match(prompt,/面向灵巧操作的视觉-语言-动作模型（Vision-Language-Action Models for Dexterous Manipulation）/);
  assert.match(prompt,/作者 \/ 年份：Alice Chen, Bob Wu（2025）/);
  assert.match(prompt,/来源：https:\/\/arxiv\.org\/abs\/2503\.12345/);
  assert.match(prompt,/笔记路径：`projects\/个人工作台\/论文库\/0123456789abcdef01234567\/阅读笔记\.md`/);
  assert.match(prompt,/PDF 路径：`raw\/assets\/papers\/0123456789abcdef01234567\.pdf`/);
  assert.match(prompt,/当前版本：原文/);
  assert.match(prompt,/当前页码：第 2 页 \/ 共 4 页/);
  assert.match(prompt,/AGENTS\.md/);
  assert.match(prompt,/wiki\/index\.md/);
  assert.match(prompt,/wiki\/log\.md/);
  assert.doesNotMatch(prompt,/选中原文/);
 });

 await test('compare prompt handles bilingual/zh PDF paths, missing note, and optional author/year',()=>{
  const minimal={
   id:'fedcba9876543210fedcba98',
   title:'Local Robotics Paper',
   authors:'',
   source:'',
   pdfPath:'/raw/assets/papers/fedcba9876543210fedcba98.pdf',
   pages:[{paragraphs:['a']},{paragraphs:['b']}],
   zotero:{fields:{date:'2024-09-01'}},
   layoutPdf:{dualPath:'projects/个人工作台/论文库/fedcba9876543210fedcba98/pdf/dual.pdf'}
  };
  const prompt=buildAgentPrompt({paper:minimal,action:'compare',mode:'bilingual',page:99,noteExists:false});
  assert.match(prompt,/年份：2024/);
  assert.doesNotMatch(prompt,/作者：/);
  assert.match(prompt,/来源：本地 PDF/);
  assert.match(prompt,/尚未生成/);
  assert.match(prompt,/paper\.json/);
  assert.match(prompt,/PDF 路径：`raw\/assets\/papers\/fedcba9876543210fedcba98\.pdf`/);
  assert.match(prompt,/当前译文 PDF 路径：`projects\/个人工作台\/论文库\/fedcba9876543210fedcba98\/pdf\/dual\.pdf`/);
  assert.match(prompt,/当前版本：中英对照/);
  assert.match(prompt,/当前页码：第 2 页 \/ 共 2 页/);
  assert.match(prompt,/与已有知识对比/);
 });

 await test('ask prompt requires question and formats selected excerpt',()=>{
  assert.throws(()=>buildAgentPrompt({paper:samplePaper,action:'ask',question:'   '}),/请输入要交给 Agent 的问题/);
  const prompt=buildAgentPrompt({
   paper:samplePaper,
   action:'ask',
   question:'这个动作分块策略和 ACT 有什么本质区别？',
   mode:'zh',
   page:3,
   selection:{text:'Action chunking predicts H future steps.\nWe use flow matching.',page:3,mode:'pdf'}
  });
  assert.match(prompt,/当前版本：中文/);
  assert.match(prompt,/当前译文 PDF 路径：`projects\/个人工作台\/论文库\/0123456789abcdef01234567\/pdf\/zh\.pdf`/);
  assert.match(prompt,/### 选中原文（原文 · 第 3 页）/);
  assert.match(prompt,/> Action chunking predicts H future steps\.\n> We use flow matching\./);
  assert.match(prompt,/这个动作分块策略和 ACT 有什么本质区别？/);
 });

 await test('year extraction supports published date, zotero date and arXiv id fallback',()=>{
  assert.equal(extractPaperYear({source:'https://arxiv.org/abs/2406.09246'}),'2024');
  assert.equal(extractPaperYear({source:'https://arxiv.org/abs/cs/0601001'}),'2006');
  assert.equal(extractPaperYear({title:'No Date'}),'');
 });

 await test('direct send uses active idle session and focuses Claudian',async()=>{
  const calls=[],notices=[];
  const app={
   plugins:{
    getPlugin:id=>id==='realclaudian'?{
     api:{
      version:1,
      getActiveSessionId:()=>'sess-1',
      listSessions:async()=>({sessions:[{sessionId:'sess-1',status:'idle',active:true}]}),
      send:async(id,opts)=>{calls.push(['send',id,opts]);return 'started';},
      openSession:async(id,opts)=>{calls.push(['openSession',id,opts]);}
     }
    }:null
   }
  };
  const res=await sendToClaudian(app,'hello agent',{notify:m=>notices.push(m),writeClipboard:async()=>{throw new Error('should not copy');}});
  assert.equal(res.ok,true);
  assert.equal(res.queued,false);
  assert.deepEqual(calls,[['send','sess-1',{text:'hello agent'}],['openSession','sess-1',{focus:true}]]);
  assert.match(notices[0],/已发送到 Claudian/);
 });

 await test('running session sends with queue mode and notifies queued',async()=>{
  const calls=[],notices=[];
  const app={
   plugins:{
    getPlugin:()=>({
     api:{
      version:1,
      getActiveSessionId:()=>'sess-run',
      listSessions:async()=>({sessions:[{sessionId:'sess-run',status:'running',active:true}]}),
      send:async(id,opts)=>{calls.push(['send',id,opts]);return 'queued';},
      openSession:async(id,opts)=>{calls.push(['openSession',id,opts]);}
     }
    })
   }
  };
  const res=await sendToClaudian(app,'queued prompt',{notify:m=>notices.push(m)});
  assert.equal(res.ok,true);
  assert.equal(res.queued,true);
  assert.deepEqual(calls[0],['send','sess-run',{text:'queued prompt',mode:'queue'}]);
  assert.match(notices[0],/已排队/);
 });

 await test('no active session triggers new-tab or open-view and polls before sending',async()=>{
  let active=null;
  const commands=[];
  const app={
   commands:{
    executeCommandById:id=>{
     commands.push(id);
     if(id==='realclaudian:new-tab')return false;
     if(id==='realclaudian:open-view'){active='sess-opened';return true;}
     return false;
    }
   },
   plugins:{
    getPlugin:()=>({
     api:{
      version:1,
      getActiveSessionId:()=>active,
      listSessions:async()=>({sessions:[{sessionId:'sess-opened',status:'idle',active:true}]}),
      send:async()=>'started',
      openSession:async()=>{}
     }
    })
   }
  };
  const res=await sendToClaudian(app,'wake up',{sleep:async()=>{},notify:()=>{}});
  assert.equal(res.ok,true);
  assert.equal(res.sessionId,'sess-opened');
  assert.deepEqual(commands,['realclaudian:new-tab','realclaudian:open-view']);
 });

 await test('permission rejection copies prompt, reveals panel and instructs settings path',async()=>{
  let copied='',revealed=false;
  const notices=[];
  const leaf={getViewState:()=>({type:'claudian-view'}),view:{containerEl:{isShown:()=>true}}};
  const app={
   workspace:{
    iterateAllLeaves:fn=>fn(leaf),
    revealLeaf:l=>{if(l===leaf)revealed=true;}
   },
   commands:{executeCommandById:()=>{throw new Error('must not toggle an already-shown claudian view');}},
   plugins:{
    getPlugin:()=>({
     api:{
      version:1,
      getActiveSessionId:()=>'sess-locked',
      listSessions:async()=>({sessions:[]}),
      send:async()=>{throw new Error('Other plugins are not allowed to act through the Claudian API. The user can allow it in Claudian settings.');},
      openSession:async()=>{}
     }
    })
   }
  };
  const res=await sendToClaudian(app,'my prompt',{writeClipboard:async t=>{copied=t;},notify:m=>notices.push(m)});
  assert.equal(res.ok,false);
  assert.equal(res.fallback,true);
  assert.equal(copied,'my prompt');
  assert.equal(revealed,true);
  assert.ok(isClaudianPermissionError(new Error('Other plugins are not allowed to act through the Claudian API.')));
  assert.match(notices[0],/Claudian 设置 → 通用 → 高级/);
  assert.match(notices[0],/允许其他插件通过 Plugin API 操作/);
 });

 await test('missing plugin or incompatible api version falls back cleanly',async()=>{
  let copied='';
  const notices=[];
  const missingApp={plugins:{getPlugin:()=>null}};
  const r1=await sendToClaudian(missingApp,'p1',{writeClipboard:async t=>{copied=t;},notify:m=>notices.push(m)});
  assert.equal(r1.fallback,true);
  assert.equal(copied,'p1');
  assert.match(notices[0],/未检测到已启用的 Claudian/);

  const badVerApp={plugins:{getPlugin:()=>({api:{version:2}})}};
  const r2=await sendToClaudian(badVerApp,'p2',{writeClipboard:async t=>{copied=t;},notify:m=>notices.push(m)});
  assert.equal(r2.fallback,true);
  assert.equal(copied,'p2');
  assert.match(notices[1],/版本不兼容/);
 });

 await test('revealClaudianPanel avoids toggling closed when leaf exists',()=>{
  let executed=false,revealed=false;
  const leaf={getViewState:()=>({type:'claudian-view'}),view:{containerEl:{isShown:()=>true}}};
  const app={
   workspace:{iterateAllLeaves:fn=>fn(leaf),revealLeaf:()=>{revealed=true;}},
   commands:{executeCommandById:()=>{executed=true;return true;}}
  };
  assert.equal(revealClaudianPanel(app),true);
  assert.equal(revealed,true);
  assert.equal(executed,false);
 });

 await test('buildClaudianChatPrompt formats first turn with full paths and follow-up compactly',()=>{
  const first=buildClaudianChatPrompt({paper:samplePaper,mode:'pdf',page:2,question:'查一下 LICENSE 能否商用',includeFullContext:true});
  assert.match(first,/【论文阅读器上下文】/);
  assert.match(first,/projects\/个人工作台\/论文库\/0123456789abcdef01234567\/paper\.json/);
  assert.match(first,/查一下 LICENSE 能否商用/);
  const follow=buildClaudianChatPrompt({paper:samplePaper,mode:'pdf',page:4,selection:{page:4,text:'MIT license'},question:'这句什么意思',includeFullContext:false});
  assert.doesNotMatch(follow,/【论文阅读器上下文】/);
  assert.match(follow,/第 4 页/);
  assert.match(follow,/> MIT license/);
  assert.match(follow,/这句什么意思/);
 });

 await test('resolveClaudianSessionId prefers bound session, then active, then latest session',async()=>{
  const app={
   plugins:{
    getPlugin:()=>({
     api:{
      version:1,
      getActiveSessionId:()=>null,
      send:async()=>{},
      read:async()=>'',
      listSessions:async()=>({sessions:[{sessionId:'s-latest',status:'idle'},{sessionId:'s-bound',status:'idle'}]})
     }
    })
   }
  };
  assert.equal(await resolveClaudianSessionId(app,'s-bound'),'s-bound');
  assert.equal(await resolveClaudianSessionId(app,'s-missing'),'s-latest');
 });

 await test('streamClaudianChat streams tool activity, multi-block text, approval state, and reads final reply',async()=>{
  const listeners=new Map();
  const emit=(name,payload)=>{for(const fn of (listeners.get(name)||[]))fn(payload);};
  const workspace={
   on:(name,fn)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);return {name,fn};},
   offref:ref=>{listeners.get(ref.name)?.delete(ref.fn);}
  };
  const progressEvents=[],interactionEvents=[];
  const app={
   workspace,
   plugins:{
    getPlugin:()=>({
     api:{
      version:1,
      getActiveSessionId:()=>'sess-stream',
      listSessions:async()=>({sessions:[{sessionId:'sess-stream',status:'idle'}]}),
      send:async(sid,payload)=>{
       assert.equal(sid,'sess-stream');
       assert.match(payload.text,/LICENSE/);
       queueMicrotask(()=>{
        emit('claudian:turn-progress',{sessionId:'sess-stream',kind:'tool',toolId:'t1',toolName:'WebFetch',status:'running'});
        emit('claudian:interaction-requested',{sessionId:'sess-stream',interactionId:'int-1'});
        emit('claudian:interaction-settled',{sessionId:'sess-stream',interactionId:'int-1'});
        emit('claudian:turn-progress',{sessionId:'sess-stream',kind:'text',messageId:'m1',blockIndex:0,text:'第一段检查结果'});
        emit('claudian:turn-progress',{sessionId:'sess-stream',kind:'text',messageId:'m1',blockIndex:1,text:'第二段结论：允许商用'});
        emit('claudian:turn-ended',{sessionId:'sess-stream'});
       });
       return 'started';
      },
      read:async()=>'最终完整回复：Apache-2.0 允许商用'
     }
    })
   }
  };
  const out=await streamClaudianChat({
   app,
   sessionId:'sess-stream',
   prompt:'查 LICENSE',
   timeoutMs:2000,
   onProgress:ev=>progressEvents.push(ev),
   onInteraction:ev=>interactionEvents.push(ev)
  });
  assert.equal(out.status,'complete');
  assert.equal(out.text,'最终完整回复：Apache-2.0 允许商用');
  assert.ok(progressEvents.some(e=>e.activity.includes('WebFetch')));
  assert.ok(progressEvents.some(e=>e.text.includes('第一段检查结果\n\n第二段结论')));
  assert.deepEqual(interactionEvents.map(e=>e.pending),[true,false]);
  assert.equal(listeners.get('claudian:turn-ended').size,0);
 });

 await test('streamClaudianChat aborts cleanly and interrupts Claudian session',async()=>{
  const listeners=new Map();
  const workspace={
   on:(name,fn)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);return {name,fn};},
   offref:ref=>{listeners.get(ref.name)?.delete(ref.fn);}
  };
  let interrupted=false;
  const controller=new AbortController();
  const app={
   workspace,
   plugins:{
    getPlugin:()=>({
     api:{
      version:1,
      getActiveSessionId:()=>'sess-abort',
      listSessions:async()=>({sessions:[{sessionId:'sess-abort',status:'idle'}]}),
      send:async(_sid,payload)=>{
       if(payload.mode==='interrupt'){interrupted=true;return 'interrupted';}
       queueMicrotask(()=>controller.abort());
       return 'started';
      },
      read:async()=>''
     }
    })
   }
  };
  await assert.rejects(()=>streamClaudianChat({app,sessionId:'sess-abort',prompt:'test',timeoutMs:2000,signal:controller.signal}),e=>e.name==='AbortError');
  assert.equal(interrupted,true);
 });

 await test('claudian-pdf-chip respects Enter/Cmd+Enter send rules and IME composition',()=>{
  assert.equal(isSendKeyEvent({key:'Enter',isComposing:false,shiftKey:false,metaKey:false,ctrlKey:false,altKey:false},false),true);
  assert.equal(isSendKeyEvent({key:'Enter',isComposing:true,shiftKey:false,metaKey:false,ctrlKey:false,altKey:false},false),false);
  assert.equal(isSendKeyEvent({key:'Enter',isComposing:false,shiftKey:true,metaKey:false,ctrlKey:false,altKey:false},false),false);
  assert.equal(isSendKeyEvent({key:'Enter',isComposing:false,shiftKey:false,metaKey:false,ctrlKey:false,altKey:false},true),false);
  assert.equal(isSendKeyEvent({key:'Enter',isComposing:false,shiftKey:false,metaKey:true,ctrlKey:false,altKey:false},true),true);
  assert.equal(formatSnippet('  hello   world  ',20),'hello world');
  assert.equal(formatSnippet('a'.repeat(30),10),'aaaaaaaaa…');
 });

 console.log(`PASS: ${count} Claudian paper-reader bridge prompt, session and fallback checks`);
})().catch(e=>{console.error(e);process.exit(1);});
