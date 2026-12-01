// 한 줄 동화단 서버
// - public/ 폴더의 앱(index.html)을 보여 주고
// - /ws 에서 WebSocket으로 방(rooms)과 함께 만든 책(books)을 실시간으로 나눠요.
// 로그인은 없고, 방 코드(숫자 4개)만 알면 들어올 수 있어요.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROOM_MAX_AGE = 1000 * 60 * 60 * 24 * 3; // 방은 3일 뒤에 지워요.
const MAX_BOOKS = 2000;

// ---------- 저장소: { rooms: {코드: 방}, books: {id: 책} } ----------
let store = { rooms: {}, books: {} };
try { store = Object.assign(store, JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))); } catch (e) { /* 처음 실행이면 파일이 없어요 */ }
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(DATA_FILE, JSON.stringify(store), err => { if (err) console.error('저장 실패', err.message); });
  }, 1000);
}

// 경로는 rooms/1234 또는 books/<id> 두 가지만 받아요.
function parsePath(p, kind) {
  if (typeof p !== 'string') return null;
  if (kind === 'col') return (p === 'rooms' || p === 'books') ? { col: p } : null;
  let m = /^rooms\/(\d{4})$/.exec(p);
  if (m) return { col: 'rooms', id: m[1] };
  m = /^books\/([A-Za-z0-9_-]{1,40})$/.exec(p);
  if (m) return { col: 'books', id: m[1] };
  return null;
}
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const clone = v => JSON.parse(JSON.stringify(v));
// update: 객체는 안쪽까지 합치고, null은 그 칸을 지워요. 배열은 통째로 바꿔요.
function merge(target, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v === null) delete target[k];
    else if (isObj(v) && isObj(target[k])) merge(target[k], v);
    else target[k] = clone(v);
  }
  return target;
}
function validBook(b) {
  return isObj(b) && typeof b.title === 'string' && b.title.length > 0 && b.title.length <= 40 && Array.isArray(b.lines) && b.lines.length <= 200;
}

// ---------- 구독: 바뀌면 보고 있는 화면에 바로 보내요 ----------
const subs = new Set(); // {ws, sid, path, kind}
function payload(sub) {
  if (sub.kind === 'doc') { const t = parsePath(sub.path, 'doc'); return store[t.col][t.id] ?? null; }
  return Object.entries(store[sub.path]);
}
function push(sub) { if (sub.ws.readyState === 1) sub.ws.send(JSON.stringify({ sid: sub.sid, data: payload(sub) })); }
function changed(col, id) {
  for (const s of subs) if (s.path === col + '/' + id || s.path === col) push(s);
  scheduleSave();
}

// ---------- 요청 처리 ----------
function handle(ws, m) {
  const reply = (ok, extra) => ws.send(JSON.stringify(Object.assign({ id: m.id, ok }, extra)));
  if (m.op === 'sub') {
    if (!parsePath(m.path, m.kind === 'col' ? 'col' : 'doc') || typeof m.sid !== 'string') return;
    if (m.kind === 'col' && m.path === 'rooms') return; // 방 목록은 아무에게도 보여 주지 않아요.
    const sub = { ws, sid: m.sid, path: m.path, kind: m.kind === 'col' ? 'col' : 'doc' };
    subs.add(sub); ws.subs.add(sub); push(sub);
    return;
  }
  if (m.op === 'unsub') { for (const s of ws.subs) if (s.sid === m.sid) { subs.delete(s); ws.subs.delete(s); } return; }

  const t = parsePath(m.path, 'doc');
  if (!t) return reply(false, { code: 'invalid_argument' });
  const coll = store[t.col];
  if (m.op === 'get') return reply(true, { data: coll[t.id] ?? null });
  if (m.op === 'delete') { delete coll[t.id]; changed(t.col, t.id); return reply(true); }
  if (!isObj(m.data)) return reply(false, { code: 'invalid_argument' });
  if (m.op === 'set') {
    if (t.col === 'books' && !validBook(m.data)) return reply(false, { code: 'invalid_argument' });
    if (t.col === 'books' && !coll[t.id] && Object.keys(coll).length >= MAX_BOOKS) return reply(false, { code: 'quota_exceeded' });
    coll[t.id] = clone(m.data);
  } else if (m.op === 'update') {
    if (!coll[t.id]) coll[t.id] = {};
    merge(coll[t.id], m.data);
    if (t.col === 'books' && !validBook(coll[t.id])) { delete coll[t.id]; changed(t.col, t.id); return reply(false, { code: 'invalid_argument' }); }
  } else return reply(false, { code: 'invalid_argument' });
  changed(t.col, t.id);
  reply(true);
}

// ---------- 표준국어대사전 찾기 (/api/dict?q=단어) ----------
// 국립국어원 오픈 API 키는 Render 환경 변수 STDICT_API_KEY에만 넣어요. 화면(브라우저)에는 키가 가지 않아요.
const STDICT = process.env.STDICT_BASE || 'https://stdict.korean.go.kr/api';
const dictCache = new Map(); // 같은 단어는 다시 묻지 않아요. (최대 3000개)
const clean = w => String(w || '').replace(/[\^\-ㆍ·]/g, '').replace(/\d+$/, '').trim();
async function stdictGet(endpoint, params) {
  const qs = new URLSearchParams(Object.assign({ key: process.env.STDICT_API_KEY, req_type: 'json' }, params));
  const r = await fetch(`${STDICT}/${endpoint}?${qs}`, { signal: AbortSignal.timeout(7000) });
  const text = await r.text();
  if (!text.trim()) return null; // 결과가 없으면 빈 글자가 와요.
  try { return JSON.parse(text); } catch (e) { throw new Error('사전 응답을 읽지 못했어요: ' + text.slice(0, 120)); }
}
// 응답 안 어디에 있든 relation_info(비슷한말, 반대말 등)를 모두 모아요.
function collectRelations(node, out) {
  if (Array.isArray(node)) { node.forEach(n => collectRelations(n, out)); return out; }
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'relation_info' && Array.isArray(v)) v.forEach(r => r && r.word && out.push({ word: clean(r.word), type: String(r.type || '') }));
    else if (typeof v === 'object') collectRelations(v, out);
  }
  return out;
}
const asArray = v => Array.isArray(v) ? v : v ? [v] : [];
async function lookupDict(q) {
  const s = await stdictGet('search.do', { q, num: 10, sort: 'dict', advanced: 'y', method: 'exact' });
  const items = asArray(s && s.channel && s.channel.item).filter(it => clean(it.word) === q).slice(0, 4);
  const entries = items.map(it => ({ word: clean(it.word), sup: it.sup_no || '', pos: it.pos || '', definition: asArray(it.sense)[0]?.definition || '', code: it.target_code }));
  const rels = [];
  await Promise.all(entries.map(async e => {
    try { const v = await stdictGet('view.do', { q: e.code, method: 'target_code' }); collectRelations(v, rels); } catch (err) { console.error('사전 자세히 보기 실패', err.message); }
  }));
  const pick = re => [...new Set(rels.filter(r => re.test(r.type) && r.word && r.word !== q).map(r => r.word))];
  return {
    word: q,
    entries: entries.map(({ code, ...rest }) => rest),
    similar: pick(/비슷한/),
    opposite: pick(/반대/),
    related: pick(/참고/),
  };
}
async function handleDict(req, res) {
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (!process.env.STDICT_API_KEY) return send(503, { error: 'no_key', message: '서버에 사전 API 키가 아직 없어요.' });
  const q = clean(new URL(req.url, 'http://x').searchParams.get('q')).slice(0, 30);
  if (!/^[가-힣]+$/.test(q)) return send(400, { error: 'bad_word', message: '한글 단어만 찾을 수 있어요.' });
  if (dictCache.has(q)) return send(200, dictCache.get(q));
  try {
    const data = await lookupDict(q);
    if (dictCache.size >= 3000) dictCache.delete(dictCache.keys().next().value);
    dictCache.set(q, data);
    send(200, data);
  } catch (err) {
    console.error('사전 찾기 실패', err.message);
    send(502, { error: 'upstream', message: '사전에 연결하지 못했어요. 잠시 뒤에 다시 해 보세요.' });
  }
}

// ---------- 웹 서버 ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (url === '/api/dict') return void handleDict(req, res);
  const file = path.normalize(path.join(PUBLIC_DIR, url === '/' ? 'index.html' : url === '/memo' ? 'memo.html' : url));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });
wss.on('connection', ws => {
  ws.subs = new Set();
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    try { handle(ws, m); } catch (e) { console.error(e); try { ws.send(JSON.stringify({ id: m.id, ok: false, code: 'unavailable' })); } catch (_) {} }
  });
  ws.on('close', () => { for (const s of ws.subs) subs.delete(s); });
});
// 끊긴 연결 정리 + 오래된 방 지우기
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
}, 30000);
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of Object.entries(store.rooms)) if (!r.createdAt || now - r.createdAt > ROOM_MAX_AGE) { delete store.rooms[code]; changed('rooms', code); }
}, 1000 * 60 * 60);

server.listen(PORT, () => console.log(`한 줄 동화단이 ${PORT}번 포트에서 열렸어요`));
