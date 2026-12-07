// 이미 넣은 묶음에서 단어 빼기/무리 지우기: node words/fix.js "묶음id:단어" ... "-무리:무리id"
const fs=require('fs'),path=require('path');const F=path.join(__dirname,'..','public','words','synonyms.json');const d=JSON.parse(fs.readFileSync(F,'utf8'));
for(const a of process.argv.slice(2)){
  if(a.startsWith('-무리:')){d.groups=d.groups.filter(g=>g.id!==a.slice(4));continue;}
  const [id,w]=a.split(':');const c=d.synonyms.find(c=>c.id===id)||d.groups.find(g=>g.id===id);if(!c){console.error('없는 묶음 '+id);process.exit(1);}
  c.words=c.words.filter(x=>x!==w);
}
d.synonyms=d.synonyms.filter(c=>c.words.length>=2);
const ids=new Set(d.synonyms.map(c=>c.id));d.antonyms=d.antonyms.filter(([a,b])=>ids.has(a)&&ids.has(b));
fs.writeFileSync(F,JSON.stringify(d));require('./check.js');
