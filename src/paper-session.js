'use strict';

const VALID_TABS=new Set(['summary','paper']);
const VALID_MODES=new Set(['pdf','bilingual','zh']);
const VALID_TOOLS=new Set(['select','hand']);
const VALID_LIBRARY_MODES=new Set(['local','arxiv','recommend']);
const MAX_SAVED_PAPERS=100;

function clamp(n,min,max,fallback){
 const v=Number(n);
 if(!Number.isFinite(v))return fallback;
 return Math.max(min,Math.min(max,v));
}

function normalizePaperEntry(raw={}){
 return {
  tab:VALID_TABS.has(raw.tab)?raw.tab:'summary',
  mode:VALID_MODES.has(raw.mode)?raw.mode:'pdf',
  page:Math.max(1,Math.floor(clamp(raw.page,1,9999,1))),
  pageFraction:clamp(raw.pageFraction,0,0.98,0),
  pdfZoom:clamp(raw.pdfZoom,0.5,2,1),
  pdfTool:VALID_TOOLS.has(raw.pdfTool)?raw.pdfTool:'select',
  summaryScrollTop:Math.max(0,Math.round(clamp(raw.summaryScrollTop,0,1e7,0))),
  updatedAt:Number.isFinite(Number(raw.updatedAt))?Number(raw.updatedAt):Date.now()
 };
}

function normalizeSessionStore(raw={}){
 const byPaper={};
 if(raw&&typeof raw.byPaper==='object'&&raw.byPaper){
  for(const [id,entry] of Object.entries(raw.byPaper)){
   if(typeof id==='string'&&id&&entry&&typeof entry==='object'){
    byPaper[id]=normalizePaperEntry(entry);
   }
  }
 }
 return {
  activePaperId:typeof raw?.activePaperId==='string'&&raw.activePaperId?raw.activePaperId:null,
  libraryMode:VALID_LIBRARY_MODES.has(raw?.libraryMode)?raw.libraryMode:'local',
  libraryFilter:typeof raw?.libraryFilter==='string'&&raw.libraryFilter?raw.libraryFilter:'all',
  libraryCategory:typeof raw?.libraryCategory==='string'?raw.libraryCategory:'*',
  libraryQuery:typeof raw?.libraryQuery==='string'?raw.libraryQuery:'',
  byPaper
 };
}

function pruneSavedPapers(byPaper,maxEntries=MAX_SAVED_PAPERS){
 const entries=Object.entries(byPaper);
 if(entries.length<=maxEntries)return byPaper;
 entries.sort((a,b)=>(b[1].updatedAt||0)-(a[1].updatedAt||0));
 return Object.fromEntries(entries.slice(0,maxEntries));
}

function recordPaperState(store,snapshot={}){
 const next=normalizeSessionStore(store);
 if(snapshot.libraryMode&&VALID_LIBRARY_MODES.has(snapshot.libraryMode)){
  next.libraryMode=snapshot.libraryMode;
 }
 if(typeof snapshot.libraryFilter==='string')next.libraryFilter=snapshot.libraryFilter;
 if(typeof snapshot.libraryCategory==='string')next.libraryCategory=snapshot.libraryCategory;
 if(typeof snapshot.libraryQuery==='string')next.libraryQuery=snapshot.libraryQuery;

 if(snapshot.id){
  next.activePaperId=snapshot.id;
  next.byPaper[snapshot.id]=normalizePaperEntry({
   ...next.byPaper[snapshot.id],
   ...snapshot,
   updatedAt:snapshot.updatedAt??Date.now()
  });
  next.byPaper=pruneSavedPapers(next.byPaper);
 }else if(snapshot.clearActive){
  next.activePaperId=null;
 }
 return next;
}

function forgetPaper(store,paperId){
 const next=normalizeSessionStore(store);
 if(next.activePaperId===paperId)next.activePaperId=null;
 if(paperId&&next.byPaper[paperId])delete next.byPaper[paperId];
 return next;
}

/**
 * Decide the exact PaperView state when opening `openPapers(id, options)`.
 * - No id & not forced to library: resume `store.activePaperId` with its saved reading position.
 * - Explicit id: open that paper and restore its last reading bookmark (tab/mode/page/zoom/scroll).
 * - forceLibrary: open library view; only clear `activePaperId` when `clearActive` is true
 *   (so peeking at 每日推荐 / arXiv 搜索 won't forget the paper you were reading).
 */
function resolveOpenTarget(store,id,options={}){
 const s=normalizeSessionStore(store);
 const {
  libraryMode='local',
  forceLibrary=false,
  clearActive=false,
  tab,
  mode,
  page,
  pdfZoom,
  pdfTool
 }=options||{};

 if(forceLibrary&&!id){
  return {
   state:{
    id:null,
    libraryMode:VALID_LIBRARY_MODES.has(libraryMode)?libraryMode:'local',
    tab:'summary',
    mode:'pdf',
    page:1,
    pageFraction:0,
    pdfZoom:1,
    pdfTool:'select',
    summaryScrollTop:0,
    libraryFilter:s.libraryFilter,
    libraryCategory:s.libraryCategory,
    libraryQuery:s.libraryQuery
   },
   nextStore:clearActive?{...s,activePaperId:null}:s
  };
 }

 const targetId=id||s.activePaperId||null;
 if(!targetId){
  return {
   state:{
    id:null,
    libraryMode:VALID_LIBRARY_MODES.has(libraryMode)?libraryMode:'local',
    tab:'summary',
    mode:'pdf',
    page:1,
    pageFraction:0,
    pdfZoom:1,
    pdfTool:'select',
    summaryScrollTop:0,
    libraryFilter:s.libraryFilter,
    libraryCategory:s.libraryCategory,
    libraryQuery:s.libraryQuery
   },
   nextStore:s
  };
 }

 const saved=s.byPaper[targetId]?normalizePaperEntry(s.byPaper[targetId]):normalizePaperEntry({});
 const nextState={
  id:targetId,
  libraryMode:'local',
  tab:VALID_TABS.has(tab)?tab:saved.tab,
  mode:VALID_MODES.has(mode)?mode:saved.mode,
  page:Number.isInteger(page)?Math.max(1,page):saved.page,
  pageFraction:Number.isInteger(page)&&page!==saved.page?0:saved.pageFraction,
  pdfZoom:Number.isFinite(Number(pdfZoom))?clamp(pdfZoom,0.5,2,1):saved.pdfZoom,
  pdfTool:VALID_TOOLS.has(pdfTool)?pdfTool:saved.pdfTool,
  summaryScrollTop:saved.summaryScrollTop,
  libraryFilter:s.libraryFilter,
  libraryCategory:s.libraryCategory,
  libraryQuery:s.libraryQuery
 };

 return {
  state:nextState,
  nextStore:{...s,activePaperId:targetId}
 };
}

module.exports={
 normalizePaperEntry,
 normalizeSessionStore,
 recordPaperState,
 forgetPaper,
 resolveOpenTarget
};
