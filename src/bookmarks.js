'use strict';
const {createHash}=require('crypto');
const {fastRead}=require('./fast-read');

const BOOKMARKS_PATH='projects/个人工作台/常用导航.json';
const CATEGORIES=['公司平台','数据与训练','运维监控','资讯与论文','AI 工具','常用工具','其他'];
const ENVS=['','生产','测试','内网'];

const DEFAULT_ITEMS=[
 {
  id:'nav-wujiehot',
  title:'WujieHOT 具身资讯',
  url:'https://wujiehot.vercel.app',
  category:'资讯与论文',
  env:'',
  username:'',
  hasSecret:false,
  pinned:true,
  note:'具身智能与机器人前沿资讯聚合',
  updatedAt:'2026-11-20T05:04:19Z'
 },
 {
  id:'nav-arxiv-ro',
  title:'arXiv cs.RO (Robotics)',
  url:'https://arxiv.org/list/cs.RO/recent',
  category:'资讯与论文',
  env:'',
  username:'',
  hasSecret:false,
  pinned:true,
  note:'机器人方向最新预印本论文',
  updatedAt:'2026-11-20T05:04:19Z'
 },
 {
  id:'nav-hf-spaces',
  title:'Hugging Face Robotics',
  url:'https://huggingface.co/spaces',
  category:'AI 工具',
  env:'',
  username:'',
  hasSecret:false,
  pinned:false,
  note:'开源模型、数据集与机器人演示空间',
  updatedAt:'2026-11-20T05:04:19Z'
 }
];

function clean(s,max=300){
 return String(s??'').replace(/[\r\n\t]+/g,' ').trim().slice(0,max);
}

function validateItem(raw){
 if(!raw||typeof raw!=='object')throw new Error('导航条目无效。');
 const title=clean(raw.title,120);
 if(!title)throw new Error('请填写网站或平台名称。');
 const url=clean(raw.url,1000);
 if(!url||!/^https?:\/\/\S+$/i.test(url))throw new Error('请输入有效的 http:// 或 https:// 链接地址。');
 const category=clean(raw.category||'常用工具',40)||'常用工具';
 const env=ENVS.includes(clean(raw.env,20))?clean(raw.env,20):'';
 const username=clean(raw.username,120);
 const note=clean(raw.note,500);
 const pinned=Boolean(raw.pinned);
 const id=clean(raw.id,64)||('nav-'+createHash('sha256').update(title+'|'+url).digest('hex').slice(0,12));
 return{
  id,
  title,
  url,
  category,
  env,
  username,
  hasSecret:Boolean(raw.hasSecret),
  pinned,
  note,
  updatedAt:raw.updatedAt||new Date().toISOString()
 };
}

function createBookmarksService(plugin){
 const vault=plugin.app.vault;
 const listeners=new Set();
 let memCache=null;
 const emit=()=>{for(const fn of listeners)try{fn();}catch{}};

 function getSecretsMap(){
  try{
   const store=plugin.dailyServices?.store();
   return store?.data?.navSecrets||{};
  }catch{
   return {};
  }
 }

 function setSecret(id,password){
  const store=plugin.dailyServices?.store();
  if(!store)throw new Error('本机加密存储不可用，无法保存密码或 Token。');
  const nextSecrets={...(store.data.navSecrets||{})};
  const val=String(password??'').trim();
  if(val)nextSecrets[id]=val;
  else delete nextSecrets[id];
  store.write({...store.data,navSecrets:nextSecrets});
 }

 async function loadAll({force=false}={}){
  let items=memCache;
  if(!items||force){
   const file=vault.getAbstractFileByPath(BOOKMARKS_PATH);
   if(!file){
    items=DEFAULT_ITEMS.map(validateItem);
    await saveAll(items);
   }else{
    try{
     const parsed=JSON.parse(await fastRead(vault,file));
     items=Array.isArray(parsed?.items)?parsed.items.map(validateItem):DEFAULT_ITEMS.map(validateItem);
    }catch{
     items=DEFAULT_ITEMS.map(validateItem);
    }
   }
   memCache=items;
  }
  const secrets=getSecretsMap();
  return items.map(item=>({
   ...item,
   hasSecret:Boolean(secrets[item.id]||item.hasSecret)
  }));
 }

 async function saveAll(items){
  const validated=items.map(validateItem);
  memCache=validated;
  await plugin.ensureFolders('projects/个人工作台');
  const payload=JSON.stringify({version:1,updatedAt:new Date().toISOString(),items:validated},null,2);
  const file=vault.getAbstractFileByPath(BOOKMARKS_PATH);
  if(file)await vault.modify(file,payload);
  else await vault.create(BOOKMARKS_PATH,payload);
  emit();
 }

 async function upsert(entry,{password}={}){
  const items=await loadAll();
  const cleanEntry=validateItem({
   ...entry,
   updatedAt:new Date().toISOString()
  });
  if(password!==undefined){
   const trimmed=String(password).trim();
   setSecret(cleanEntry.id,trimmed);
   cleanEntry.hasSecret=Boolean(trimmed);
  }else{
   const secrets=getSecretsMap();
   cleanEntry.hasSecret=Boolean(secrets[cleanEntry.id]);
  }
  const idx=items.findIndex(x=>x.id===cleanEntry.id);
  if(idx>=0)items[idx]=cleanEntry;
  else items.unshift(cleanEntry);
  await saveAll(items);
  return cleanEntry;
 }

 async function remove(id){
  const items=(await loadAll()).filter(x=>x.id!==id);
  try{setSecret(id,'');}catch{}
  await saveAll(items);
 }

 async function togglePin(id){
  const items=await loadAll();
  const target=items.find(x=>x.id===id);
  if(!target)throw new Error('未找到该导航项。');
  target.pinned=!target.pinned;
  target.updatedAt=new Date().toISOString();
  await saveAll(items);
  return target;
 }

 function getPassword(id){
  const secrets=getSecretsMap();
  return secrets[id]||'';
 }

 return{
  BOOKMARKS_PATH,
  CATEGORIES,
  ENVS,
  loadAll,
  upsert,
  remove,
  togglePin,
  getPassword,
  setSecret,
  subscribe(fn){
   listeners.add(fn);
   return()=>listeners.delete(fn);
  }
 };
}

module.exports={
 BOOKMARKS_PATH,
 CATEGORIES,
 ENVS,
 DEFAULT_ITEMS,
 validateItem,
 createBookmarksService
};
