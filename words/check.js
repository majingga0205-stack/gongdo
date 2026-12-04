// 단어장 검사 + 정리: node words/check.js
// - public/words/synonyms.json 을 검사하고, 한 묶음이 한 줄이 되게 다시 정리해요.
// - words/done.txt 에 이미 들어 있는 단어 목록을 새로 써요. (새 단어를 넣기 전에 여기서 찾아보면 돼요.)
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'public', 'words', 'synonyms.json');
const DONE = path.join(__dirname, 'done.txt');
const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const errors = [], warns = [];

const synIds = new Set();
for (const c of d.synonyms) {
  if (synIds.has(c.id)) errors.push(`비슷한 말 묶음 id가 겹쳐요: ${c.id}`);
  synIds.add(c.id);
  if (!Number.isInteger(c.batch)) errors.push(`batch 번호가 없어요: ${c.id}`);
  if (c.words.length < 2) errors.push(`단어가 2개보다 적어요: ${c.id}`);
  for (const w of c.words) if (!/^[가-힣]+$/.test(w)) errors.push(`한글 단어가 아니에요: ${c.id} → "${w}"`);
  const dup = c.words.filter((w, i) => c.words.indexOf(w) !== i);
  if (dup.length) errors.push(`한 묶음 안에 같은 단어가 두 번 있어요: ${c.id} → ${dup.join(', ')}`);
}
const grpIds = new Set();
for (const g of d.groups) {
  if (grpIds.has(g.id)) errors.push(`같은 무리 id가 겹쳐요: ${g.id}`);
  grpIds.add(g.id);
  for (const w of g.words) if (!/^[가-힣]+$/.test(w)) errors.push(`한글 단어가 아니에요: ${g.id} → "${w}"`);
}
const antiSeen = new Set();
for (const [a, b] of d.antonyms) {
  if (!synIds.has(a)) errors.push(`반대말 짝의 묶음이 없어요: ${a}`);
  if (!synIds.has(b)) errors.push(`반대말 짝의 묶음이 없어요: ${b}`);
  const k = [a, b].sort().join('|');
  if (antiSeen.has(k)) warns.push(`반대말 짝이 두 번 있어요: ${a} ↔ ${b}`);
  antiSeen.add(k);
}
// 단어 → 묶음 (여러 묶음에 있는 단어는 뜻이 여러 개라 괜찮지만, 알려만 줘요)
const where = new Map();
const note = (w, tag) => { if (!where.has(w)) where.set(w, []); where.get(w).push(tag); };
d.synonyms.forEach(c => c.words.forEach(w => note(w, '비슷:' + c.id)));
d.groups.forEach(g => g.words.forEach(w => note(w, '무리:' + g.id)));
for (const [w, tags] of where) { const s = tags.filter(t => t.startsWith('비슷:')); if (s.length > 1) warns.push(`여러 비슷한 말 묶음에 있어요: ${w} (${s.join(', ')})`); }
const all = new Set(where.keys());
for (const [form, head] of Object.entries(d.aliases)) if (!all.has(head)) errors.push(`바뀐 모양의 기본형이 단어장에 없어요: ${form} → ${head}`);

// 한 묶음이 한 줄이 되게 다시 쓰기
const j = v => JSON.stringify(v);
const text = `{\n "about": ${j(d.about)},\n "version": ${j(d.version)},\n "synonyms": [\n${d.synonyms.map(c => `  {"id": ${j(c.id)}, "batch": ${c.batch}, "words": ${j(c.words)}}`).join(',\n')}\n ],\n "antonyms": [\n${d.antonyms.map(p => '  ' + j(p)).join(',\n')}\n ],\n "groups": [\n${d.groups.map(g => `  {"id": ${j(g.id)}, "batch": ${g.batch}, "words": ${j(g.words)}}`).join(',\n')}\n ],\n "aliases": {\n${Object.entries(d.aliases).map(([k, v]) => `  ${j(k)}: ${j(v)}`).join(',\n')}\n },\n "nounsEndingDa": ${j(d.nounsEndingDa)}\n}\n`;
JSON.parse(text);
fs.writeFileSync(FILE, text);
fs.writeFileSync(DONE, '# 단어장에 이미 들어 있는 단어 (node words/check.js 가 자동으로 만들어요. 직접 고치지 마세요.)\n' + [...where].sort((a, b) => a[0].localeCompare(b[0], 'ko')).map(([w, t]) => `${w}\t${t.join(' ')}`).join('\n') + '\n');

const batches = {};
d.synonyms.forEach(c => { batches[c.batch] = batches[c.batch] || { 묶음: 0, 단어: 0 }; batches[c.batch].묶음++; batches[c.batch].단어 += c.words.length; });
console.log(`단어 ${all.size}개 · 비슷한 말 묶음 ${d.synonyms.length}개 · 반대말 짝 ${d.antonyms.length}개 · 같은 무리 ${d.groups.length}개 · 바뀐 모양 ${Object.keys(d.aliases).length}개`);
console.log('batch별 비슷한 말:', JSON.stringify(batches));
if (warns.length) console.log(`\n알림 ${warns.length}개\n- ` + warns.join('\n- '));
if (errors.length) { console.log(`\n고칠 것 ${errors.length}개\n- ` + errors.join('\n- ')); process.exit(1); }
console.log('\n문제 없어요.');
