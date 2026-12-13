'use strict';
const assert=require('node:assert/strict');
const {
 tokenize,
 parseMarkdownForIndex,
 extractFrontmatterTags,
 extractSnippet,
 highlightSegments,
 VaultSearchEngine,
 classifyVaultFile
}=require('../src/vault-search');

let checks=0;

// 1. Tokenization: CJK segmentation + ASCII hyphen splitting + 0<->o folding
const toks=tokenize('NVIDIA GR00T-N1.7 双目立体视觉后训练');
assert.ok(toks.includes('gr00t-n1.7'));
assert.ok(toks.includes('gr00t'));
assert.ok(toks.includes('groot'), 'GR00T should fold to groot');
assert.ok(toks.includes('n1'));
assert.ok(toks.includes('双目'));
assert.ok(toks.includes('视觉'));
checks++;

// 2. Frontmatter & inline tag extraction
const fmInline=extractFrontmatterTags('status: active\ntags: [vla, groot, "robotics"]\ncreated: 2026-12-01');
assert.deepEqual(fmInline,['vla','groot','robotics']);
const fmList=extractFrontmatterTags('tags:\n  - #GR00T\n  - world-model\nupdated: 2026-12-01');
assert.deepEqual(fmList,['GR00T','world-model']);
const parsed=parseMarkdownForIndex([
 '---',
 'tags: [vla, groot]',
 '---',
 '',
 '# 通用人形基础模型综述',
 '',
 '本文对比了 [[OpenPI]] 与 GR00T-N1.7 在跨本体微调上的效果，详见 #embodied/post-training 标签。',
 '## 实验结论',
 '双目手眼标定误差收敛到 1.2mm 以内。'
].join('\n'));
assert.ok(parsed.tags.includes('groot'));
assert.ok(parsed.tags.includes('embodied/post-training'));
assert.ok(parsed.headings.includes('实验结论'));
assert.ok(parsed.preview.includes('GR00T-N1.7'));
checks++;

// 3. BM25 search: tag recall, GR00T<->groot folding, #tag filter, snippets & ranking
const engine=new VaultSearchEngine();
engine.upsert({
 path:'wiki/VLA/人形基础模型笔记.md',
 title:'人形基础模型笔记',
 scope:'wiki',
 badge:'VLA 与具身模型',
 folder:'VLA',
 mtime:1000,
 content:'---\ntags: [vla, groot]\n---\n\n# 人形基础模型\n\n重点整理动作专家与跨本体后训练路线。'
});
engine.upsert({
 path:'wiki/VLA/开放权重对比.md',
 title:'开放权重对比',
 scope:'wiki',
 badge:'VLA 与具身模型',
 folder:'VLA',
 mtime:2000,
 content:'---\ntags: [vla, open-source]\n---\n\n# 开放权重对比\n\n在评测中 NVIDIA GR00T-N1.7 表现突出，支持多视角输入与灵巧手动作头。'
});
engine.upsert({
 path:'projects/DemoProj/双目标定记录.md',
 title:'双目标定记录',
 scope:'project',
 badge:'DemoProj',
 folder:'',
 mtime:3000,
 content:'---\ntags: [calibration, stereo]\n---\n\n# 标定记录\n\n使用棋盘格完成双目立体相机外参标定与视差校验。'
});
engine.upsert({
 path:'raw/clippings/行业观察.md',
 title:'行业观察',
 scope:'clipping',
 badge:'原始剪藏',
 folder:'clippings',
 mtime:4000,
 content:'# 行业观察\n\n某团队近期复现了 groot 风格的双系统控制架构。'
});

// Query `groot` should hit tag note, GR00T body note, and clipping note; tag note should rank above plain body mention
const grootAll=engine.search('groot',{scope:'all'});
assert.equal(grootAll.length,3);
assert.equal(grootAll[0].path,'wiki/VLA/人形基础模型笔记.md');
assert.ok(grootAll[0].matchedTags.includes('groot'));
assert.deepEqual(grootAll[0].snippet,[],'Tag-only match without body occurrence should return empty snippet so preview/subtitle is shown');
assert.ok(grootAll[0].preview.includes('跨本体后训练'));
const gr00tHit=grootAll.find(r=>r.path==='wiki/VLA/开放权重对比.md');
assert.ok(gr00tHit,'Should match GR00T-N1.7 in body when querying groot');
assert.ok(gr00tHit.snippet.some(s=>s.hit&&/gr00t/i.test(s.text)),'Snippet should highlight GR00T');
checks++;

// Explicit `#groot` filter must restrict to notes carrying a matching tag
const tagOnly=engine.search('#groot',{scope:'all'});
assert.equal(tagOnly.length,1);
assert.equal(tagOnly[0].path,'wiki/VLA/人形基础模型笔记.md');
checks++;

// Chinese body full-text search + scope & pathPrefix isolation
const stereoProject=engine.search('双目 视差',{scope:'project',pathPrefix:'projects/DemoProj/'});
assert.equal(stereoProject.length,1);
assert.equal(stereoProject[0].path,'projects/DemoProj/双目标定记录.md');
assert.ok(stereoProject[0].snippet.some(s=>s.hit&&s.text.includes('双目')));
assert.equal(engine.search('双目 视差',{scope:'wiki'}).length,0);
checks++;

// Incremental upsert & remove
engine.upsert({
 path:'projects/DemoProj/双目标定记录.md',
 title:'双目标定记录',
 scope:'project',
 badge:'DemoProj',
 folder:'',
 mtime:3500,
 content:'---\ntags: [calibration]\n---\n\n已改为单目手眼标定方案。'
});
assert.equal(engine.search('视差',{scope:'project'}).length,0,'Updated doc should drop old terms');
assert.equal(engine.search('手眼标定',{scope:'project'}).length,1,'Updated doc should index new terms');
engine.remove('wiki/VLA/人形基础模型笔记.md');
assert.equal(engine.search('#groot',{scope:'all'}).length,0,'Removed doc should disappear from postings');
checks++;

// 4. Vault file classification
assert.equal(classifyVaultFile({path:'wiki/index.md',basename:'index'}),null);
assert.equal(classifyVaultFile({path:'wiki/log.md',basename:'log'}),null);
assert.deepEqual(classifyVaultFile({path:'wiki/VLA/OpenPI.md',basename:'OpenPI'}),{
 scope:'wiki',badge:'VLA',folder:'VLA',title:'OpenPI'
});
assert.deepEqual(classifyVaultFile({path:'raw/clippings/clip1.md',basename:'clip1'}),{
 scope:'clipping',badge:'原始剪藏',folder:'clippings',title:'clip1'
});
assert.equal(classifyVaultFile({path:'projects/A/assets/img.md',basename:'img'}),null);
checks++;

// 5. Highlight helper sanity
const segs=highlightSegments('测试 GR00T 模型',/(gr00t)/ig);
assert.deepEqual(segs,[{text:'测试 ',hit:false},{text:'GR00T',hit:true},{text:' 模型',hit:false}]);
const emptySnip=extractSnippet({bodyLines:[]},'groot');
assert.deepEqual(emptySnip,{segments:[],line:undefined});
checks++;

console.log(`verify-vault-search: ${checks} checks passed`);
