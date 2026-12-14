'use strict';
const assert=require('node:assert/strict');
const {
 normalizeSessionStore,
 recordPaperState,
 forgetPaper,
 resolveOpenTarget
}=require('../src/paper-session');

let checks=0;

// 1. Fresh store defaults to local library
let store=normalizeSessionStore();
let res=resolveOpenTarget(store,undefined,{});
assert.equal(res.state.id,null);
assert.equal(res.state.libraryMode,'local');
checks++;

// 2. Reading Paper A in bilingual PDF mode at page 7 (43% down), 125% zoom, hand tool
store=recordPaperState(store,{
 id:'paper-alpha',
 tab:'paper',
 mode:'bilingual',
 page:7,
 pageFraction:0.43,
 pdfZoom:1.25,
 pdfTool:'hand',
 summaryScrollTop:620,
 updatedAt:1000
});

// Returning from Project Space via openPapers() (id=undefined) restores exact reading state
res=resolveOpenTarget(store,undefined,{});
assert.equal(res.state.id,'paper-alpha');
assert.equal(res.state.tab,'paper');
assert.equal(res.state.mode,'bilingual');
assert.equal(res.state.page,7);
assert.equal(res.state.pageFraction,0.43);
assert.equal(res.state.pdfZoom,1.25);
assert.equal(res.state.pdfTool,'hand');
assert.equal(res.state.summaryScrollTop,620);
checks++;

// 3. Peeking at Daily Recommendations does NOT forget the active reading paper
const rec=resolveOpenTarget(store,null,{libraryMode:'recommend',forceLibrary:true,clearActive:false});
assert.equal(rec.state.id,null);
assert.equal(rec.state.libraryMode,'recommend');
assert.equal(rec.nextStore.activePaperId,'paper-alpha');
const backFromRec=resolveOpenTarget(rec.nextStore,undefined,{});
assert.equal(backFromRec.state.id,'paper-alpha');
assert.equal(backFromRec.state.page,7);
checks++;

// 4. Explicitly clicking breadcrumb "论文库" returns to library and clears activePaperId,
//    while preserving Paper A's bookmark for later re-opening
const lib=resolveOpenTarget(store,null,{libraryMode:'local',forceLibrary:true,clearActive:true});
assert.equal(lib.state.id,null);
assert.equal(lib.nextStore.activePaperId,null);
store=lib.nextStore;
assert.equal(resolveOpenTarget(store,undefined,{}).state.id,null);
const reopenA=resolveOpenTarget(store,'paper-alpha',{});
assert.equal(reopenA.state.id,'paper-alpha');
assert.equal(reopenA.state.tab,'paper');
assert.equal(reopenA.state.mode,'bilingual');
assert.equal(reopenA.state.page,7);
assert.equal(reopenA.state.pageFraction,0.43);
assert.equal(reopenA.state.pdfZoom,1.25);
assert.equal(reopenA.nextStore.activePaperId,'paper-alpha');
checks++;

// 5. Explicit page jump resets pageFraction to 0
const jump=resolveOpenTarget(store,'paper-alpha',{page:2});
assert.equal(jump.state.page,2);
assert.equal(jump.state.pageFraction,0);
checks++;

// 6. Library filters/query persist cleanly across view switches
store=recordPaperState(store,{libraryFilter:'reading',libraryCategory:'VLA',libraryQuery:'groot'});
const libAgain=resolveOpenTarget(store,null,{forceLibrary:true,clearActive:true});
assert.equal(libAgain.state.libraryFilter,'reading');
assert.equal(libAgain.state.libraryCategory,'VLA');
assert.equal(libAgain.state.libraryQuery,'groot');
checks++;

// 7. Deleting a missing paper cleans up activePaperId and byPaper
store=recordPaperState(store,{id:'paper-alpha',page:5});
store=forgetPaper(store,'paper-alpha');
assert.equal(store.activePaperId,null);
assert.equal(store.byPaper['paper-alpha'],undefined);
checks++;

// 8. Prunes oldest saved papers beyond 100 entries
let big=normalizeSessionStore();
for(let i=1;i<=110;i++){
 big=recordPaperState(big,{id:`p-${i}`,page:i,updatedAt:i*10});
}
assert.equal(Object.keys(big.byPaper).length,100);
assert.equal(big.byPaper['p-1'],undefined);
assert.equal(big.byPaper['p-110'].page,110);
checks++;

console.log(`PASS: ${checks} paper reading session restore, bookmark, and pruning checks`);
