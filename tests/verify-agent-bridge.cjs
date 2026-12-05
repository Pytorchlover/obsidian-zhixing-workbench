'use strict';
const assert=require('node:assert/strict');
const {
 extractPaperYear,
 buildAgentPrompt,
 isClaudianPermissionError,
 revealClaudianPanel,
 sendToClaudian
}=require('../src/paper-agent-bridge');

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

 console.log(`PASS: ${count} Claudian paper-reader bridge prompt, session and fallback checks`);
})().catch(e=>{console.error(e);process.exit(1);});
