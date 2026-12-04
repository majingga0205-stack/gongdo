// 새 묶음 넣기: node words/add-batch.js words/batches/batch5.txt
// 글 파일 한 줄에 하나씩:
//   묶음id|단어 단어 단어      비슷한 말 묶음 (한 묶음 안 단어는 모두 서로 이어져요)
//   ! 묶음id|묶음id            반대말 짝
//   # 무리이름|단어 단어       같은 무리
//   ~ 바뀐모양|기본형          모양이 크게 바뀌는 말 (무서운|무섭다)
//   빈 줄과 // 로 시작하는 줄은 건너뛰어요.
// 파일 이름의 숫자가 batch 번호가 돼요. 이미 있는 묶음 id는 거절해요. 끝나면 check.js 를 돌려요.
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'public', 'words', 'synonyms.json');
const src = process.argv[2];
if (!src) { console.error('사용법: node words/add-batch.js words/batches/batchN.txt'); process.exit(1); }
const batch = Number((path.basename(src).match(/\d+/) || [])[0]);
if (!batch) { console.error('파일 이름에 batch 번호를 넣어 주세요 (예: batch5.txt)'); process.exit(1); }
const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
if (d.synonyms.some(c => c.batch === batch)) { console.error(`batch ${batch} 은 이미 들어가 있어요.`); process.exit(1); }
const done = new Set(); d.synonyms.forEach(c => c.words.forEach(w => done.add(w))); d.groups.forEach(g => g.words.forEach(w => done.add(w)));
const ids = new Set(d.synonyms.map(c => c.id)), gids = new Set(d.groups.map(g => g.id));
let n = { 묶음: 0, 반대말: 0, 무리: 0, 모양: 0 }, fresh = new Set();
for (const raw of fs.readFileSync(src, 'utf8').split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('//')) continue;
  const kind = '!#~'.includes(line[0]) ? line[0] : '';
  const [a, b] = (kind ? line.slice(1) : line).split('|').map(s => s.trim());
  if (!a || !b) { console.error('잘못된 줄: ' + raw); process.exit(1); }
  if (kind === '!') { d.antonyms.push([a, b]); n.반대말++; }
  else if (kind === '~') { d.aliases[a] = b; n.모양++; }
  else {
    const words = [...new Set(b.split(/\s+/))];
    words.forEach(w => { if (!done.has(w)) fresh.add(w); });
    if (kind === '#') { if (gids.has(a)) { console.error('이미 있는 무리: ' + a); process.exit(1); } gids.add(a); d.groups.push({ id: a, batch, words }); n.무리++; }
    else { if (ids.has(a)) { console.error('이미 있는 묶음 id: ' + a); process.exit(1); } ids.add(a); d.synonyms.push({ id: a, batch, words }); n.묶음++; }
  }
}
fs.writeFileSync(FILE, JSON.stringify(d));
console.log(`batch ${batch}: 비슷한 말 묶음 ${n.묶음}, 반대말 짝 ${n.반대말}, 같은 무리 ${n.무리}, 바뀐 모양 ${n.모양}, 새 단어 ${fresh.size}개`);
require('./check.js');
