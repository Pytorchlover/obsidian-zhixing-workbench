'use strict';
const assert=require('node:assert/strict');
const {
 shortenGpuName,
 cleanErrorReason,
 parseSshConfigText,
 parseRemoteOutput,
 createGpuMonitor
}=require('../src/gpu-monitor');
const {validateItem,DEFAULT_ITEMS}=require('../src/bookmarks');

let checks=0;
(async()=>{
 assert.equal(shortenGpuName('NVIDIA A100-SXM4-80GB'),'A100 80GB');
 assert.equal(shortenGpuName('NVIDIA GeForce RTX 5090'),'RTX 5090');
 assert.equal(cleanErrorReason('Permission denied (publickey,password).',255),'SSH 认证失败 (Permission denied)');
 checks++;

 const aliases=parseSshConfigText(`
  # comment
  Host a100 a100-peer
    HostName 203.0.113.10
  Host * github.com
    User git
  Host 5090 10.0.0.10
 `);
 assert.deepEqual(aliases,['a100','a100-peer','5090','10.0.0.10']);
 checks++;

 const sampleOutput=[
  '===HOST===',
  'a100-one',
  '===GPUS===',
  '0, GPU-111, NVIDIA A100-SXM4-80GB, 20480, 81920, 15, 5, 52, 110.5, 400.0',
  '===APPS===',
  'GPU-111, 1234, /usr/bin/python3, 20480',
  '===PS===',
  '1234 researcher python3 train.py --epochs 100'
 ].join('\n');
 const parsed=parseRemoteOutput(sampleOutput);
 assert.equal(parsed.kind,'online');
 assert.equal(parsed.hostname,'a100-one');
 assert.equal(parsed.gpus.length,1);
 assert.equal(parsed.gpus[0].short_name,'A100 80GB');
 assert.equal(parsed.gpus[0].mem_free_mb,61440);
 assert.equal(parsed.gpus[0].processes[0].user,'researcher');
 assert.equal(parsed.gpus[0].processes[0].command,'python3 train.py --epochs 100');
 checks++;

 const mon=createGpuMonitor({
  listAliases:()=>['a100','a100-dup','bad-host'],
  probeHost:async alias=>{
   if(alias==='bad-host')return{alias,kind:'offline',hostname:'',reason:'连接超时',latency_ms:3000};
   return{...parseRemoteOutput(sampleOutput),alias,latency_ms:120};
  }
 });
 const snap=await mon.rescan();
 assert.equal(snap.summary.online_nodes,1);
 assert.equal(snap.summary.total_gpus,1);
 assert.equal(snap.summary.ready_gpus,1);
 assert.equal(snap.other_hosts.length,2);
 assert.equal(snap.other_hosts[0].status,'duplicate');
 assert.equal(snap.other_hosts[1].status,'offline');
 mon.dispose();
 checks++;

 assert.equal(DEFAULT_ITEMS.length,3);
 const valid=validateItem({title:'测试平台',url:'https://example.com',category:'公司平台',env:'生产',username:'admin',pinned:true});
 assert.equal(valid.title,'测试平台');
 assert.throws(()=>validateItem({title:'无链接',url:'ftp://bad'}));
 checks++;

 console.log(`PASS: ${checks} GPU monitor SSH parser, host deduplication, and bookmark validation checks`);
})().catch(e=>{console.error(e);process.exit(1);});
