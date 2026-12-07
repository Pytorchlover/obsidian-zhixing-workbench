'use strict';
const assert=require('node:assert/strict');
const {
 projectDirOf,
 isProjectNotePath,
 discoverProjects,
 searchProjects,
 collectRecentNotes,
 formatRelativeTime,
 sanitizeNoteName,
 sanitizeSubfolder,
 resolveVaultFileHref
}=require('../src/projects-core');

const mk=(path,mtime)=>{
 const file=path.slice(path.lastIndexOf('/')+1);
 return{path,basename:file.replace(/\.md$/i,''),stat:{mtime}};
};

let checks=0;

// 1. Project path parsing and exclusions
assert.equal(projectDirOf('projects/无界开元人类行为训练平台/P1结项状态与验收指标总览.md'),'无界开元人类行为训练平台');
assert.equal(projectDirOf('projects/无界开元人类行为训练平台/会议纪要/2026-12-07_周一例会.md'),'无界开元人类行为训练平台');
assert.equal(projectDirOf('projects/个人工作台/日记/2026-12-06.md'),null);
assert.equal(projectDirOf('projects/.obsidian/workspace.md'),null);
assert.equal(projectDirOf('projects/项目总览.md'),null);
assert.equal(projectDirOf('projects/Demo/assets/diagram.md'),null);
assert.equal(isProjectNotePath('projects/OriginFlow调研/笔记.md'),true);
assert.equal(isProjectNotePath('projects/OriginFlow调研/图.png'),false);
checks++;

// 2. Discover projects: recency sorting, no-_context inclusion, pin priority, subfolder extraction
const t1=Date.UTC(2026,7,21,5,0,0);
const t2=Date.UTC(2026,10,17,12,0,0);
const t3=Date.UTC(2026,11,6,4,54,0);
const files=[
 mk('projects/OpenPI-Training-Deployment/_context.md',t1),
 mk('projects/OriginFlow调研/框架梳理.md',t2),
 mk('projects/无界开元人类行为训练平台/_context.md',t3),
 mk('projects/无界开元人类行为训练平台/P1结项状态与验收指标总览.md',t3),
 mk('projects/无界开元人类行为训练平台/会议纪要/2026-12-07_周一例会.md',t3-1000),
 mk('projects/个人工作台/日记/2026-12-06.md',t3+5000),
 mk('wiki/VLA/VLA MOC.md',t3+4000),
 mk('wiki/index.md',t3+4000),
 mk('wiki/VLA/视频示教ICL与VLA后训练对比.md',t3+3000),
 mk('wiki/reviews/2026-W49 知识周复盘.md',t3+2000)
];

const discovered=discoverProjects(files);
assert.deepEqual(discovered.map(p=>p.dir),['无界开元人类行为训练平台','OriginFlow调研','OpenPI-Training-Deployment']);
assert.equal(discovered[0].docCount,3);
assert.equal(discovered[0].regularCount,2);
assert.deepEqual(discovered[0].folders,['会议纪要']);
assert.equal(discovered[0].hasRootDocs,true);
assert.equal(discovered[0].latestDoc.basename,'P1结项状态与验收指标总览');
assert.equal(discovered[1].contextPath,null);
checks++;

// 3. Pinned projects float to top in pin order
const pinned=discoverProjects(files,{pinned:['OpenPI-Training-Deployment','OriginFlow调研']});
assert.deepEqual(pinned.map(p=>p.dir),['OpenPI-Training-Deployment','OriginFlow调研','无界开元人类行为训练平台']);
assert.equal(pinned[0].pinned,true);
assert.equal(pinned[2].pinned,false);
checks++;

// 4. Penetrating search across project names and child docs
const hitDoc=searchProjects(discovered,'例会');
assert.equal(hitDoc.length,1);
assert.equal(hitDoc[0].project.dir,'无界开元人类行为训练平台');
assert.equal(hitDoc[0].matchedDocs.length,1);
assert.equal(hitDoc[0].matchedDocs[0].basename,'2026-12-07_周一例会');

const hitFolder=searchProjects(discovered,'会议纪要');
assert.equal(hitFolder.length,1);
assert.equal(hitFolder[0].matchedDocs.length,1);

const hitProject=searchProjects(discovered,'OpenPI');
assert.equal(hitProject.length,1);
assert.equal(hitProject[0].projectHit,true);
checks++;

// 5. Unified recent notes across projects + wiki with scope filters
const allRecent=collectRecentNotes(files,{scope:'all',limit:6});
assert.deepEqual(allRecent.map(n=>n.basename),['视频示教ICL与VLA后训练对比','2026-W49 知识周复盘','P1结项状态与验收指标总览','_context','2026-12-07_周一例会','框架梳理']);
assert.equal(allRecent[0].source,'wiki');
assert.equal(allRecent[0].badge,'VLA');
assert.equal(allRecent[1].badge,'复盘');
assert.equal(allRecent[2].source,'project');
assert.equal(allRecent[2].badge,'无界开元人类行为训练平台');
assert.equal(allRecent[3].title,'无界开元人类行为训练平台 · 项目上下文');

const projOnly=collectRecentNotes(files,{scope:'project',limit:5});
assert.ok(projOnly.every(n=>n.source==='project'));
const wikiOnly=collectRecentNotes(files,{scope:'wiki',limit:5});
assert.deepEqual(wikiOnly.map(n=>n.basename),['视频示教ICL与VLA后训练对比','2026-W49 知识周复盘']);
checks++;

// 6. Relative time formatting (Beijing Time)
const now=Date.parse('2026-12-06T10:30:00+08:00');
assert.equal(formatRelativeTime(Date.parse('2026-12-06T04:54:00+08:00'),now),'今天 04:54');
assert.equal(formatRelativeTime(Date.parse('2026-12-05T21:05:00+08:00'),now),'昨天 21:05');
assert.equal(formatRelativeTime(Date.parse('2026-11-17T08:00:00+08:00'),now),'11/17');
assert.equal(formatRelativeTime(Date.parse('2025-05-03T08:00:00+08:00'),now),'2025/05/03');
checks++;

// 7. Note filename & subfolder sanitization
assert.equal(sanitizeNoteName(' 2026-12-08_评审记录.md '),'2026-12-08_评审记录');
assert.throws(()=>sanitizeNoteName(''));
assert.throws(()=>sanitizeNoteName('../escape'));
assert.throws(()=>sanitizeNoteName('a/b'));
assert.equal(sanitizeSubfolder(' /会议纪要/ '), '会议纪要');
assert.equal(sanitizeSubfolder(''), '');
assert.throws(()=>sanitizeSubfolder('../bad'));
assert.throws(()=>sanitizeSubfolder('.hidden'));
checks++;

// 8. Claudian file:// href resolution inside vault
const vaultBase='/tmp/mock-vault';
assert.deepEqual(
 resolveVaultFileHref('file:///tmp/mock-vault/wiki/Embodied-Platform/RoboData%20%E6%B5%81%E7%A8%8B.md',vaultBase),
 {path:'wiki/Embodied-Platform/RoboData 流程.md',line:undefined}
);
assert.deepEqual(
 resolveVaultFileHref('file:///tmp/mock-vault/projects/Demo/notes.md#L12-L20',vaultBase),
 {path:'projects/Demo/notes.md',line:11}
);
assert.equal(resolveVaultFileHref('file:///etc/passwd',vaultBase),null);
assert.equal(resolveVaultFileHref('https://example.com/a.md',vaultBase),null);
checks++;

console.log(`PASS: ${checks} project hub, recency sorting, penetrating search and unified recent notes checks`);
