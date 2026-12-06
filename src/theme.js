'use strict';
const {setIcon}=require('obsidian');
const KEY='zhixing-theme';
const OPTIONS=[['dark','深色','moon'],['system','跟随系统','monitor'],['light','浅色','sun']];
const syncs=new Set();
function preference(){try{const value=localStorage.getItem(KEY);return value==='light'||value==='dark'?value:'system';}catch{return 'system';}}
function resolved(){const choice=preference();if(choice!=='system')return choice;return window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}
function paint(){
 if(document.body)document.body.dataset.zdTheme=resolved();
 for(const entry of [...syncs]){
  if(entry.node&&!entry.node.isConnected){syncs.delete(entry);continue;}
  entry.sync();
 }
}
function choose(key){try{if(key==='system')localStorage.removeItem(KEY);else localStorage.setItem(KEY,key);}catch{}paint();}
function mount(parent){
 for(const entry of [...syncs])if(entry.node&&!entry.node.isConnected)syncs.delete(entry);
 const group=parent.createEl('div',{cls:'zd-theme-switch'});
 group.setAttribute('role','radiogroup');
 group.setAttribute('aria-label','外观');
 const thumb=group.createEl('span',{cls:'zd-theme-thumb'});
 thumb.setAttribute('aria-hidden','true');
 const buttons=[];
 for(const [key,label,icon] of OPTIONS){
  const button=group.createEl('button',{cls:'zd-theme-choice'});
  button.type='button';
  button.setAttribute('role','radio');
  button.title=label;
  button.setAttribute('aria-label',label);
  const mark=button.createEl('span',{cls:'zd-icon'});
  setIcon(mark,icon);
  button.onclick=()=>choose(key);
  buttons.push([key,button]);
 }
 const sync=()=>{const current=preference();const index=Math.max(0,OPTIONS.findIndex(item=>item[0]===current));thumb.style.transform=`translateX(${index*100}%)`;for(const [key,button] of buttons)button.setAttribute('aria-checked',String(key===current));};
 const entry={node:group,sync};
 syncs.add(entry);sync();
 return ()=>syncs.delete(entry);
}
function slot(side){const box=side.createEl('div',{cls:'zd-theme-slot'});mount(box);return box;}
function install(){
 paint();
 const query=window.matchMedia('(prefers-color-scheme: dark)');
 const onChange=()=>{if(preference()==='system')paint();};
 query.addEventListener('change',onChange);
 return ()=>{query.removeEventListener('change',onChange);syncs.clear();};
}
module.exports={mount,slot,paint,install};
