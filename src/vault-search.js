'use strict';
const {fastRead}=require('./fast-read');
const {projectDirOf,projectTitleOf,WIKI_LABELS}=require('./projects-core');

const ZH_SEGMENTER=typeof Intl!=='undefined'&&typeof Intl.Segmenter==='function'
 ?new Intl.Segmenter('zh-CN',{granularity:'word'})
 :null;

function normalizeFold(s){
 return String(s||'').toLocaleLowerCase().replace(/^#+/,'').trim();
}

function zeroToO(token){
 if(/[a-z]/.test(token)&&token.includes('0'))return token.replace(/0/g,'o');
 return '';
}

function tokenize(text){
 const s=String(text||'').toLocaleLowerCase();
 if(!s.trim())return [];
 const out=[];
 // 1. ASCII/alphanumeric words (supports #tags, hyphenated names, versions, GR00T -> groot)
 for(const m of s.matchAll(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g)){
  const full=m[0];
  out.push(full);
  const fullFold=zeroToO(full);
  if(fullFold&&fullFold!==full)out.push(fullFold);
  if(/[._-]/.test(full)){
   for(const part of full.split(/[._-]+/)){
    if(!part)continue;
    out.push(part);
    const fold=zeroToO(part);
    if(fold&&fold!==part)out.push(fold);
   }
  }
 }
 // 2. CJK words via native Intl.Segmenter + bigrams for partial phrase recall
 for(const m of s.matchAll(/[\u4e00-\u9fff]+/g)){
  const run=m[0];
  if(run.length===1){
   out.push(run);
   continue;
  }
  if(ZH_SEGMENTER){
   for(const seg of ZH_SEGMENTER.segment(run)){
    const w=seg.segment;
    if(!w)continue;
    out.push(w);
    if(w.length>=3){
     for(let i=0;i<w.length-1;i++)out.push(w.slice(i,i+2));
    }
   }
  }
  if(run.length>=2){
   for(let i=0;i<run.length-1;i++)out.push(run.slice(i,i+2));
  }
 }
 return out;
}

function extractFrontmatterTags(fmText){
 const tags=[];
 const lines=String(fmText||'').split(/\r?\n/);
 let inTags=false;
 for(const line of lines){
  const inline=line.match(/^\s*tags\s*:\s*\[([^\]]*)\]/i);
  if(inline){
   for(const part of inline[1].split(',')){
    const t=part.trim().replace(/^['"#]+|['"]+$/g,'').trim();
    if(t)tags.push(t);
   }
   inTags=false;
   continue;
  }
  const single=line.match(/^\s*tags\s*:\s*(\S.*)$/i);
  if(single){
   for(const part of single[1].split(/[,\s]+/)){
    const t=part.trim().replace(/^['"#]+|['"]+$/g,'').trim();
    if(t)tags.push(t);
   }
   inTags=false;
   continue;
  }
  if(/^\s*tags\s*:\s*$/i.test(line)){
   inTags=true;
   continue;
  }
  if(inTags){
   const item=line.match(/^\s*-\s+(.+)$/);
   if(item){
    const t=item[1].trim().replace(/^['"#]+|['"]+$/g,'').trim();
    if(t)tags.push(t);
   }else if(/^\s*\S/.test(line)){
    inTags=false;
   }
  }
 }
 return tags;
}

function parseMarkdownForIndex(raw){
 const text=String(raw||'');
 let fmText='',body=text,bodyStartLine=0;
 if(text.startsWith('---\n')||text.startsWith('---\r\n')){
  const end=text.indexOf('\n---',3);
  if(end>0){
   fmText=text.slice(4,end);
   const afterEnd=text.indexOf('\n',end+4);
   const cut=afterEnd>=0?afterEnd+1:end+4;
   bodyStartLine=text.slice(0,cut).split(/\r?\n/).length-1;
   body=text.slice(cut);
  }
 }

 const tagSet=new Set(extractFrontmatterTags(fmText));
 const headings=[];
 const cleanLines=[];
 let preview='';
 let inFence=false;

 for(const line of body.split(/\r?\n/)){
  if(/^\s*(?:```|~~~)/.test(line)){
   inFence=!inFence;
   cleanLines.push('');
   continue;
  }
  if(inFence){
   cleanLines.push(line);
   continue;
  }
  const h=line.match(/^\s{0,3}#{1,6}\s+(.+)/);
  if(h)headings.push(h[1].replace(/[*`[\]]/g,'').trim());

  // Extract inline #tags (not URLs or headings)
  for(const tm of line.matchAll(/(?:^|[\s(（【,，;；])#([a-zA-Z0-9_\-\u4e00-\u9fff/]+)/g)){
   const tag=tm[1];
   if(tag&&!/^\d+$/.test(tag))tagSet.add(tag);
  }

  const cleaned=line
   .replace(/<!--[\s\S]*?-->/g,'')
   .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g,'$2')
   .replace(/\[\[([^\]]+)\]\]/g,'$1')
   .replace(/!\[[^\]]*\]\([^)]*\)/g,'')
   .replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
   .replace(/^\s{0,3}#{1,6}\s+/,'')
   .replace(/^\s{0,3}>\s?(?:\[![^\]]+\]\s*)?/,'')
   .replace(/[*`~]/g,'')
   .trim();
  cleanLines.push(cleaned);
  if(!preview&&cleaned&&!h&&cleaned.length>=8&&!/^[-=|: ]+$/.test(cleaned)){
   preview=cleaned.length>120?cleaned.slice(0,120)+'…':cleaned;
  }
 }

 return {
  tags:[...tagSet],
  headings:headings.join(' '),
  bodyLines:cleanLines,
  body:cleanLines.join('\n'),
  bodyStartLine,
  preview
 };
}

function buildMatchRegex(rawQuery){
 const terms=[];
 const seen=new Set();
 const addTerm=t=>{
  const clean=normalizeFold(t);
  if(!clean||clean.length<1||seen.has(clean))return;
  seen.add(clean);
  terms.push(clean);
 };
 for(const part of String(rawQuery||'').trim().split(/\s+/)){
  if(!part)continue;
  addTerm(part);
  // Also allow matching GR00T when user searches groot (and vice versa)
  const f=normalizeFold(part);
  if(/^[a-z0-9._-]+$/.test(f)&&f.includes('o')){
   addTerm(f.replace(/o/g,'0'));
  }
  if(/^[a-z0-9._-]+$/.test(f)&&f.includes('0')){
   addTerm(f.replace(/0/g,'o'));
  }
 }
 if(!terms.length)return null;
 terms.sort((a,b)=>b.length-a.length);
 const escaped=terms.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 return new RegExp(`(${escaped.join('|')})`,'ig');
}

function highlightSegments(text,regex){
 const s=String(text||'');
 if(!s||!regex)return [{text:s,hit:false}];
 regex.lastIndex=0;
 const parts=[];
 let last=0,m;
 while((m=regex.exec(s))!==null){
  if(m.index>last)parts.push({text:s.slice(last,m.index),hit:false});
  parts.push({text:m[0],hit:true});
  last=m.index+m[0].length;
  if(m[0].length===0)regex.lastIndex++;
 }
 if(last<s.length)parts.push({text:s.slice(last),hit:false});
 return parts.length?parts:[{text:s,hit:false}];
}

function extractSnippet(doc,rawQuery,maxLen=130){
 const regex=buildMatchRegex(rawQuery);
 if(!regex||!doc.bodyLines?.length)return {segments:[],line:undefined};
 let bestIdx=-1,bestScore=0,bestPos=0;
 for(let i=0;i<doc.bodyLines.length;i++){
  const line=doc.bodyLines[i];
  if(!line||line.length<2)continue;
  regex.lastIndex=0;
  let hits=0,firstPos=-1,m;
  while((m=regex.exec(line))!==null){
   if(firstPos<0)firstPos=m.index;
   hits++;
   if(hits>=6)break;
  }
  if(hits>bestScore){
   bestScore=hits;
   bestIdx=i;
   bestPos=firstPos;
  }
 }
 if(bestIdx<0)return {segments:[],line:undefined};
 const rawLine=doc.bodyLines[bestIdx];
 let start=Math.max(0,bestPos-36);
 let end=Math.min(rawLine.length,start+maxLen);
 if(end-start<maxLen&&start>0)start=Math.max(0,end-maxLen);
 const excerpt=(start>0?'…':'')+rawLine.slice(start,end)+(end<rawLine.length?'…':'');
 return {
  segments:highlightSegments(excerpt,regex),
  line:(doc.bodyStartLine||0)+bestIdx
 };
}

function countTerms(tokens){
 const map=new Map();
 for(const t of tokens)map.set(t,(map.get(t)||0)+1);
 return map;
}

class VaultSearchEngine{
 constructor(){
  this.docs=new Map(); // path -> indexed doc
  this.postings=new Map(); // term -> Set<path>
  this.totalBodyLen=0;
 }
 size(){return this.docs.size;}
 remove(path){
  const prev=this.docs.get(path);
  if(!prev)return;
  this.totalBodyLen=Math.max(0,this.totalBodyLen-prev.bodyLen);
  for(const term of prev.allTerms){
   const set=this.postings.get(term);
   if(set){
    set.delete(path);
    if(!set.size)this.postings.delete(term);
   }
  }
  this.docs.delete(path);
 }
 upsert(entry){
  if(!entry?.path)return;
  this.remove(entry.path);
  const parsed=entry.bodyLines?entry:parseMarkdownForIndex(entry.content||'');
  const title=String(entry.title||'');
  const tags=Array.isArray(entry.tags)?entry.tags:(parsed.tags||[]);
  const headings=entry.headings!==undefined?entry.headings:(parsed.headings||'');
  const folder=String(entry.folder||'');
  const body=parsed.body||'';
  const titleTf=countTerms(tokenize(title));
  const tagTf=countTerms(tokenize(tags.join(' ')));
  const headingTf=countTerms(tokenize(headings));
  const folderTf=countTerms(tokenize(folder+' '+(entry.badge||'')));
  const bodyTokens=tokenize(body);
  const bodyTf=countTerms(bodyTokens);
  const allTerms=new Set([...titleTf.keys(),...tagTf.keys(),...headingTf.keys(),...folderTf.keys(),...bodyTf.keys()]);
  const bodyLen=Math.max(1,bodyTokens.length);
  const normalizedTags=tags.map(t=>({raw:t,norm:normalizeFold(t),fold:zeroToO(normalizeFold(t))||normalizeFold(t)}));

  const doc={
   path:entry.path,
   title,
   titleLower:title.toLocaleLowerCase(),
   titleFold:zeroToO(title.toLocaleLowerCase())||title.toLocaleLowerCase(),
   scope:entry.scope||'wiki',
   badge:entry.badge||'',
   folder,
   mtime:Number(entry.mtime||0),
   tags,
   normalizedTags,
   headingsLower:headings.toLocaleLowerCase(),
   bodyLower:body.toLocaleLowerCase(),
   bodyLines:parsed.bodyLines||[],
   bodyStartLine:parsed.bodyStartLine||0,
   preview:parsed.preview||'',
   bodyLen,
   titleTf,
   tagTf,
   headingTf,
   folderTf,
   bodyTf,
   allTerms
  };
  this.docs.set(entry.path,doc);
  this.totalBodyLen+=bodyLen;
  for(const term of allTerms){
   let set=this.postings.get(term);
   if(!set){set=new Set();this.postings.set(term,set);}
   set.add(entry.path);
  }
 }
 search(rawQuery,{scope='all',pathPrefix='',limit=30}={}){
  const q=String(rawQuery||'').trim();
  if(!q)return [];
  const rawParts=q.split(/\s+/).filter(Boolean);
  const queryTerms=[...new Set(tokenize(q))];
  const tagQueries=rawParts.filter(p=>p.startsWith('#')).map(p=>normalizeFold(p)).filter(Boolean);
  const plainParts=rawParts.map(p=>normalizeFold(p)).filter(Boolean);

  // Gather candidate paths from inverted index (plus substring fallback for short/tag queries)
  const candidates=new Set();
  for(const term of queryTerms){
   const set=this.postings.get(term);
   if(set)for(const p of set)candidates.add(p);
  }
  const needSubstringScan=candidates.size===0||plainParts.some(p=>p.length<=2);
  if(needSubstringScan){
   for(const [path,doc] of this.docs){
    if(candidates.has(path))continue;
    if(plainParts.some(p=>{
     const pf=zeroToO(p)||p;
     return doc.titleLower.includes(p)||doc.titleFold.includes(pf)||doc.bodyLower.includes(p)||doc.normalizedTags.some(t=>t.norm.includes(p)||t.fold.includes(pf));
    })){
     candidates.add(path);
    }
   }
  }

  const N=Math.max(1,this.docs.size);
  const avgdl=Math.max(1,this.totalBodyLen/N);
  const k1=1.4,b=0.72;
  const regex=buildMatchRegex(q);
  const results=[];

  for(const path of candidates){
   const doc=this.docs.get(path);
   if(!doc)continue;
   if(scope!=='all'&&doc.scope!==scope)continue;
   if(pathPrefix&&!path.startsWith(pathPrefix))continue;

   // Enforce explicit #tag filter if user typed #tag
   if(tagQueries.length){
    const allTagOk=tagQueries.every(tq=>{
     const tqFold=zeroToO(tq)||tq;
     return doc.normalizedTags.some(t=>t.norm===tq||t.fold===tqFold||t.norm.includes(tq));
    });
    if(!allTagOk)continue;
   }

   let score=0;
   let matchedTerms=0;

   for(const term of queryTerms){
    const df=this.postings.get(term)?.size||0;
    if(!df)continue;
    const idf=Math.log(1+(N-df+0.5)/(df+0.5));
    const tfTitle=doc.titleTf.get(term)||0;
    const tfTag=doc.tagTf.get(term)||0;
    const tfHead=doc.headingTf.get(term)||0;
    const tfFolder=doc.folderTf.get(term)||0;
    const tfBody=doc.bodyTf.get(term)||0;
    const weightedTf=tfTitle*6+tfTag*5+tfHead*3.5+tfFolder*2.2+tfBody;
    if(weightedTf>0){
     matchedTerms++;
     const norm=weightedTf*(k1+1)/(weightedTf+k1*(1-b+b*(doc.bodyLen/avgdl)));
     score+=idf*norm;
    }
   }

   // Exact tag, title, heading & phrase bonuses
   const matchedTags=[];
   for(const part of plainParts){
    const partFold=zeroToO(part)||part;
    if(doc.titleLower.includes(part)||doc.titleFold.includes(partFold))score+=12;
    if(doc.headingsLower.includes(part))score+=5;
    if(doc.bodyLower.includes(part))score+=3;
    for(const t of doc.normalizedTags){
     if(t.norm===part||t.fold===partFold){
      score+=14;
      if(!matchedTags.includes(t.raw))matchedTags.push(t.raw);
     }else if(t.norm.includes(part)||t.fold.includes(partFold)){
      score+=7;
      if(!matchedTags.includes(t.raw))matchedTags.push(t.raw);
     }
    }
   }

   // Coverage bonus when multi-term query hits all parts
   if(queryTerms.length>1&&matchedTerms>0){
    score*=0.6+0.4*(matchedTerms/queryTerms.length);
   }
   if(score<=0)continue;

   const snip=extractSnippet(doc,q);
   results.push({
    path:doc.path,
    title:doc.title,
    titleSegments:highlightSegments(doc.title,regex),
    scope:doc.scope,
    badge:doc.badge,
    folder:doc.folder,
    mtime:doc.mtime,
    tags:doc.tags,
    matchedTags,
    snippet:snip.segments,
    preview:doc.preview||'',
    matchLine:snip.line,
    score
   });
  }

  results.sort((a,b)=>(b.score-a.score)||(b.mtime-a.mtime)||a.title.localeCompare(b.title,'zh-CN'));
  return results.slice(0,Math.max(1,Number(limit)||30));
 }
}

function classifyVaultFile(file){
 const p=file?.path||'';
 if(!p.endsWith('.md'))return null;
 if(p.startsWith('wiki/')){
  if(p==='wiki/index.md'||p==='wiki/log.md')return null;
  const parts=p.split('/');
  const cat=parts.length>2?parts[1]:'general';
  return {scope:'wiki',badge:WIKI_LABELS[cat]||cat,folder:parts.length>2?parts[1]:'',title:file.basename};
 }
 if(p.startsWith('projects/')){
  if(p.includes('/plugin/')||p.includes('/设计预览/')||p.includes('/assets/'))return null;
  if(p.startsWith('projects/个人工作台/日记/')){
   return {scope:'project',badge:'每日记录',folder:'日记',title:file.basename};
  }
  const dir=projectDirOf(p);
  if(!dir)return null;
  const projTitle=projectTitleOf(dir);
  const rest=p.slice(`projects/${dir}/`.length);
  const slash=rest.lastIndexOf('/');
  return {
   scope:'project',
   badge:projTitle,
   folder:slash>0?rest.slice(0,slash):'',
   title:file.basename==='_context'?`${projTitle} · 项目上下文`:file.basename
  };
 }
 if(p.startsWith('raw/clippings/')){
  return {scope:'clipping',badge:'原始剪藏',folder:'clippings',title:file.basename};
 }
 return null;
}

function createVaultSearch(plugin){
 const app=plugin.app;
 const engine=new VaultSearchEngine();
 const indexedMtimes=new Map();
 let dirty=true;
 let indexing=null;

 const markDirty=file=>{
  if(!file?.path||file.path.endsWith('.md')){
   dirty=true;
   if(file?.path)indexedMtimes.delete(file.path);
  }
 };
 plugin.registerEvent(app.vault.on('create',markDirty));
 plugin.registerEvent(app.vault.on('modify',markDirty));
 plugin.registerEvent(app.vault.on('delete',file=>{if(file?.path){engine.remove(file.path);indexedMtimes.delete(file.path);}}));
 plugin.registerEvent(app.vault.on('rename',(file,oldPath)=>{if(oldPath){engine.remove(oldPath);indexedMtimes.delete(oldPath);}markDirty(file);}));

 async function ensureFresh(){
  if(!dirty&&engine.size()>0)return;
  if(indexing)return indexing;
  indexing=(async()=>{
   try{
    const files=app.vault.getMarkdownFiles();
    const seen=new Set();
    const toIndex=[];
    for(const f of files){
     const meta=classifyVaultFile(f);
     if(!meta)continue;
     seen.add(f.path);
     const mtime=Number(f.stat?.mtime||0);
     if(indexedMtimes.get(f.path)!==mtime){
      toIndex.push({file:f,meta,mtime});
     }
    }
    for(const existingPath of [...indexedMtimes.keys()]){
     if(!seen.has(existingPath)){
      engine.remove(existingPath);
      indexedMtimes.delete(existingPath);
     }
    }
    const BATCH=24;
    for(let i=0;i<toIndex.length;i+=BATCH){
     const slice=toIndex.slice(i,i+BATCH);
     await Promise.all(slice.map(async({file,meta,mtime})=>{
      try{
       const content=await fastRead(app.vault,file,{timeoutMs:2500,skipEvicted:true});
       if(typeof content==='string'){
        engine.upsert({
         path:file.path,
         title:meta.title,
         scope:meta.scope,
         badge:meta.badge,
         folder:meta.folder,
         mtime,
         content
        });
        indexedMtimes.set(file.path,mtime);
       }
      }catch{}
     }));
    }
    dirty=false;
   }finally{
    indexing=null;
   }
  })();
  return indexing;
 }

 async function search(query,options={}){
  await ensureFresh();
  return engine.search(query,options);
 }

 return {ensureFresh,search,size:()=>engine.size()};
}

module.exports={
 tokenize,
 parseMarkdownForIndex,
 extractFrontmatterTags,
 extractSnippet,
 highlightSegments,
 VaultSearchEngine,
 classifyVaultFile,
 createVaultSearch
};
