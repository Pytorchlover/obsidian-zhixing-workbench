'use strict';
// Each page keeps its layout slot. Only nearby pages allocate canvas bitmaps.
module.exports=function continuousPdf({stage,getPdf,getZoom,startPage,startFraction=0,onPage,onScroll,getTextLayer,onSelection,tool='select'}){
 let disposed=false,initialized=false,pdf,slots=[],generation=0,running=false,frame=0,width=0,current=startPage;
 const tasks=new Set(),pan=bindPan(stage,tool);
 const make=(parent,tag,cls,text)=>parent.createEl(tag,{cls,text});
 const loading=make(stage,'p','zd-muted','正在打开 PDF…');
 function activePage(){const y=stage.scrollTop+Math.min(100,stage.clientHeight/4);return slots.find(s=>s.node.offsetTop+s.node.offsetHeight>y)||slots.at(-1);}
 function currentPosition(){if(!initialized)return {page:current,fraction:Math.max(0,Math.min(0.98,Number(startFraction)||0))};const s=activePage();if(!s)return {page:current,fraction:0};const h=s.node.offsetHeight;const fraction=h>0?Math.max(0,Math.min(0.98,(stage.scrollTop-s.node.offsetTop)/h)):0;return {page:s.number,fraction};}
 function schedule(){if(disposed||!initialized||frame)return;frame=requestAnimationFrame(()=>{frame=0;if(disposed||!initialized)return;const pos=currentPosition();if(pos){current=pos.page;onPage(current);onScroll?.(pos);}void paint();});}
 function near(s){const y=stage.scrollTop,h=stage.clientHeight;return s.node.offsetTop<y+h*2&&s.node.offsetTop+s.node.offsetHeight>y-h;}
 async function paint(){if(running||disposed||!pdf)return;running=true;
  try{for(;;){if(disposed)break;const s=slots.filter(s=>near(s)&&s.version!==generation&&s.failed!==generation).sort((a,b)=>Math.abs(a.number-current)-Math.abs(b.number-current))[0];if(!s)break;const version=generation;let task;
    try{const page=await pdf.getPage(s.number);if(disposed||version!==generation)continue;const viewport=page.getViewport({scale:s.width/s.base.width}),ratio=Math.min(window.devicePixelRatio||1,2),canvas=document.createElement('canvas');canvas.className='zd-paper-canvas';canvas.setAttribute('aria-label',`PDF 第 ${s.number} 页`);canvas.width=Math.floor(viewport.width*ratio);canvas.height=Math.floor(viewport.height*ratio);canvas.style.width='100%';canvas.style.height='100%';task=page.render({canvasContext:canvas.getContext('2d'),viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0],background:'#ffffff'});tasks.add(task);await task.promise;if(disposed||version!==generation){canvas.width=0;canvas.height=0;continue;}s.node.querySelector('canvas')?.remove();s.node.append(canvas);s.node.querySelector('.zd-pdf-text')?.remove();const layer=make(s.node,'div','textLayer zd-pdf-text');layer.style.setProperty('--scale-factor',String(viewport.scale));layer.style.setProperty('--total-scale-factor',String(viewport.scale));try{const TextLayer=await getTextLayer();if(disposed||version!==generation)continue;const textTask=new TextLayer({textContentSource:await page.getTextContent(),container:layer,viewport});tasks.add(textTask);try{await textTask.render();}finally{tasks.delete(textTask);}}catch(e){if(e.name!=='AbortException'&&e.name!=='RenderingCancelledException')layer.remove();}if(disposed||version!==generation)continue;s.version=version;s.node.classList.add('is-rendered');
    }catch(e){if(!disposed&&version===generation&&e.name!=='RenderingCancelledException'){s.failed=version;s.label.textContent=`第 ${s.number} 页加载失败，点击重试`;s.label.onclick=()=>{s.failed=-1;schedule();};}}finally{if(task)tasks.delete(task);}
   }
   for(const s of slots){if(!near(s)&&Math.abs(s.number-current)>3){const canvas=s.node.querySelector('canvas');if(canvas){canvas.width=0;canvas.height=0;canvas.remove();s.node.querySelector('.zd-pdf-text')?.remove();s.version=-1;s.node.classList.remove('is-rendered');}}}
  }finally{running=false;}
 }
 function go(n,fraction=0){const s=slots[n-1];if(!s)return;current=n;const f=Math.max(0,Math.min(0.98,Number(fraction)||0));stage.scrollTop=s.node.offsetTop+f*(s.node.offsetHeight||0);onPage(n);onScroll?.({page:n,fraction:f});schedule();}
 function resize(){if(!slots.length||disposed)return;const anchor=activePage(),fraction=anchor&&anchor.node.offsetHeight>0?Math.max(0,Math.min(0.98,(stage.scrollTop-anchor.node.offsetTop)/anchor.node.offsetHeight)):0;generation++;tasks.forEach(t=>t.cancel());width=stage.clientWidth;for(const s of slots){s.width=Math.max(100,Math.min(1800,width-26))*getZoom();s.node.style.width=s.width+'px';s.node.style.height=s.width*s.base.height/s.base.width+'px';}if(anchor)stage.scrollTop=anchor.node.offsetTop+fraction*anchor.node.offsetHeight;schedule();}
 const selected=()=>{if(pan.isPanning())return;const selection=stage.ownerDocument.getSelection();if(!selection||selection.isCollapsed)return;const range=selection.getRangeAt(0);if(!stage.contains(range.startContainer)||!stage.contains(range.endContainer))return;const node=(range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement).closest('.zd-paper-page');const text=selection.toString().trim();if(text&&node)onSelection?.({text:text.slice(0,6000),page:Number(node.dataset.page),rect:range.getBoundingClientRect().toJSON()});};stage.addEventListener('mouseup',selected);stage.addEventListener('keyup',selected);
 const observer=new ResizeObserver(()=>{if(initialized&&stage.clientWidth!==width)resize();});observer.observe(stage);stage.addEventListener('scroll',schedule,{passive:true});
 const ready=(async()=>{try{pdf=await getPdf();if(disposed)return;loading.remove();for(let n=1;n<=pdf.numPages;n++){const page=await pdf.getPage(n);if(disposed)return;const node=make(stage,'div','zd-paper-page');node.dataset.page=String(n);const label=make(node,'button','zd-paper-page-placeholder',`第 ${n} 页`);label.type='button';label.tabIndex=-1;slots.push({number:n,node,label,base:page.getViewport({scale:1}),version:-1,failed:-1});}resize();initialized=true;go(Math.min(startPage,pdf.numPages),startFraction);await paint();}catch(e){if(!disposed){loading.remove();make(stage,'p','zd-muted','PDF 打开失败，请用上方“原始 PDF”打开，或切换版本重试。');}}})();
 return{ready,go,resize,isReady:()=>initialized,getPosition:currentPosition,setTool:pan.setTool,dispose(){pan.dispose();disposed=true;generation++;stage.removeEventListener('mouseup',selected);stage.removeEventListener('keyup',selected);observer.disconnect();stage.removeEventListener('scroll',schedule);cancelAnimationFrame(frame);tasks.forEach(t=>t.cancel());for(const s of slots){const canvas=s.node.querySelector('canvas');if(canvas){canvas.width=0;canvas.height=0;}}}};
};

// Drag the bounded PDF viewport without intercepting normal text selection.
function bindPan(stage,initial='select'){
 let tool=initial,drag=null,space=false;
 const doc=stage.ownerDocument;
 const enabled=()=>tool==='hand'||space;
 const update=()=>{stage.classList.toggle('is-hand-tool',enabled());stage.classList.toggle('is-panning',!!drag);};
 const end=e=>{if(!drag||e&&e.pointerId!==undefined&&e.pointerId!==drag.id)return;const id=drag.id;drag=null;if(stage.hasPointerCapture?.(id))stage.releasePointerCapture(id);update();};
 const down=e=>{if(!enabled()||e.button!==0||e.isPrimary===false||e.target.closest?.('a,input,textarea,select'))return;e.preventDefault();drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:stage.scrollLeft,top:stage.scrollTop};stage.setPointerCapture(e.pointerId);stage.focus({preventScroll:true});update();};
 const move=e=>{if(!drag||e.pointerId!==drag.id)return;e.preventDefault();stage.scrollLeft=drag.left+drag.x-e.clientX;stage.scrollTop=drag.top+drag.y-e.clientY;};
 const keydown=e=>{if(e.code!=='Space'||e.ctrlKey||e.metaKey||e.altKey||e.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;e.preventDefault();space=true;update();};
 const keyup=e=>{if(e.code==='Space'){space=false;end();update();}};
 const blur=()=>{space=false;end();update();};
 stage.addEventListener('pointerdown',down);stage.addEventListener('pointermove',move);stage.addEventListener('pointerup',end);stage.addEventListener('pointercancel',end);stage.addEventListener('lostpointercapture',end);stage.addEventListener('keydown',keydown);doc.addEventListener('keyup',keyup);doc.defaultView.addEventListener('blur',blur);
 update();
 return{setTool(value){end();tool=value==='hand'?'hand':'select';update();},isPanning:enabled,dispose(){end();stage.removeEventListener('pointerdown',down);stage.removeEventListener('pointermove',move);stage.removeEventListener('pointerup',end);stage.removeEventListener('pointercancel',end);stage.removeEventListener('lostpointercapture',end);stage.removeEventListener('keydown',keydown);doc.removeEventListener('keyup',keyup);doc.defaultView.removeEventListener('blur',blur);stage.classList.remove('is-hand-tool','is-panning');}};
}
module.exports.bindPan=bindPan;
