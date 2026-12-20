'use strict';
// 게이트웨이 준비 도우미 — 이 맥에서만 여는 로컬 웹(127.0.0.1:5199).
//   npm start → 브라우저에서 http://127.0.0.1:5199
const http = require('http');
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/config');
const { Session, STEP_DEFS } = require('./lib/session');
const { steps } = require('./lib/steps');
const claude = require('./lib/claude');
const secrets = require('./lib/secrets');

const clients = new Set();
const session = new Session(() => broadcast());

function publicState() {
  const s = session.state;
  return { ...s, running: session.running, defs: STEP_DEFS, claudeSession: undefined, testPins: cfg.TEST_PINS, server: cfg.SERVER_HOST };
}
function broadcast() {
  const data = `data: ${JSON.stringify(publicState())}\n\n`;
  for (const res of clients) res.write(data);
}

let startAgain = false;
function start() {
  if (session.running) { startAgain = true; return; } // 처음부터 다시: 이전 실행이 끝나면 시작
  startAgain = false;
  session.run(steps).then(() => {
    if (session.state.nextRequested) session.reset();
    if (startAgain) start();
  }).catch((e) => session.log(`도우미 오류: ${e.message}`, 'error'));
}

function claudeContext() {
  const s = session.state;
  const mask = secrets.masker();
  const step = STEP_DEFS[Math.min(s.current, STEP_DEFS.length - 1)];
  return mask([
    `현재 단계: ${s.current + 1}/${STEP_DEFS.length} ${step.title}`,
    `임시 호스트 이름: ${s.hostname || '-'} · 게이트웨이 ID: ${s.gatewayId || '-'} · 서버: ${cfg.SERVER_HOST}`,
    `단계 상태: ${s.steps.map((x) => `${x.title}=${x.status}${x.note ? `(${x.note})` : ''}`).join(', ')}`,
    s.error ? `최근 오류: ${s.error.message}` : '',
    '최근 로그:',
    ...s.log.slice(-60).map((l) => `${l.t} [${l.level}] ${l.msg}`),
  ].join('\n'));
}

const STATIC = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
}

const server = http.createServer(async (req, res) => {
  // 다른 사이트가 이 도우미를 조작하지 못하게(디스크를 지울 수 있는 프로그램이다)
  const okHost = [`127.0.0.1:${cfg.PORT}`, `localhost:${cfg.PORT}`].includes(req.headers.host);
  if (!okHost) { res.writeHead(403).end(); return; }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

  if (req.method === 'GET' && STATIC[url.pathname]) {
    const f = path.join(__dirname, 'public', STATIC[url.pathname]);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)], 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(publicState())}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    if (req.headers['x-provisioner'] !== '1') { json(403, { error: 'forbidden' }); return; }
    let body;
    try { body = await readBody(req); } catch { json(400, { error: 'bad json' }); return; }
    if (url.pathname === '/api/start') { start(); json(200, { ok: true }); return; }
    if (url.pathname === '/api/answer') {
      const ok = session.answer(String(body.askId || ''), String(body.value || ''), body.fields || {});
      json(ok ? 200 : 409, { ok });
      return;
    }
    if (url.pathname === '/api/reset') {
      if (session.state.current === 1 && session.running && session.state.steps[1].status === 'run') {
        json(409, { error: '카드를 굽는 중에는 처음부터 다시 할 수 없습니다.' });
        return;
      }
      session.reset();
      json(200, { ok: true });
      return;
    }
    if (url.pathname === '/api/claude') {
      const q = String(body.question || '').trim().slice(0, 2000);
      if (!q) { json(400, { error: '질문이 비었습니다.' }); return; }
      session.state.chat.push({ role: 'user', text: q }, { role: 'assistant', text: '…생각하는 중', pending: true });
      session.save();
      const r = await claude.ask({ question: q, context: claudeContext(), sessionId: session.state.claudeSession });
      const last = session.state.chat[session.state.chat.length - 1];
      if (last?.pending) { last.text = r.text; delete last.pending; }
      if (r.sessionId) session.state.claudeSession = r.sessionId;
      session.save();
      json(200, { ok: r.ok });
      return;
    }
  }
  json(404, { error: 'not found' });
});

server.listen(cfg.PORT, cfg.HOST, () => {
  console.log(`게이트웨이 준비 도우미: http://${cfg.HOST}:${cfg.PORT}`);
  // 이전 진행이 남아 있으면 이어 간다
  if (session.state.startedAt && !session.state.finishedAt) start();
});
