'use strict';
// 게이트웨이 준비 도우미 화면. 서버가 보내는 상태(SSE)를 그대로 그린다.
// 장치·로그에서 온 글자는 textContent 로만 넣는다(innerHTML 금지).

const $ = (id) => document.getElementById(id);
let S = null;
let todoKey = '';
let showAllLog = false;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Provisioner': '1' }, body: JSON.stringify(body || {}) });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    if (j.error) alert(j.error);
  }
  return r;
}

const RESULT_LABELS = {
  install: '설치 완료·서버 등록', time: '시간 동기화', sensor: '센서 수신', relay: '릴레이·개폐기 인터록',
  emergency: '비상 정지 잠금', fallback: '단독 운전 전환', reboot: '재부팅 후 재연결', recovery: '유선 복구 주소',
  fieldWifi: '현장 Wi-Fi', hostname: '게이트웨이 이름',
};

function renderHeader() {
  const parts = ['새 게이트웨이'];
  if (S.gatewayId || S.hostname) parts.push(S.gatewayId || S.hostname);
  if (S.startedAt) {
    const st = new Date(S.startedAt);
    const end = S.finishedAt ? new Date(S.finishedAt) : new Date();
    parts.push(`시작 ${st.toTimeString().slice(0, 5)}`, `${S.finishedAt ? '걸린 시간' : '경과'} ${Math.round((end - st) / 60000)}분`);
  } else parts.push('준비 전');
  $('sub').textContent = parts.join(' · ');
  const pill = $('pill');
  pill.className = 'pill';
  if (S.finishedAt || S.current >= S.steps.length) { pill.textContent = '준비 완료'; pill.classList.add('done'); }
  else if (S.error) { pill.textContent = '문제 발생'; pill.classList.add('fail'); }
  else if (S.startedAt) pill.textContent = `진행 중 ${Math.min(S.current + 1, S.steps.length)} / ${S.steps.length}`;
  else pill.textContent = '대기';
}

function renderSteps() {
  const ol = $('steps');
  ol.replaceChildren(...S.steps.map((x, i) => {
    const mark = x.status === 'done' ? '✓' : x.status === 'fail' ? '!' : x.status === 'skip' ? '–' : String(i + 1);
    return h('li', { class: x.status, 'aria-current': x.status === 'run' ? 'step' : null },
      h('span', { class: 'm', 'aria-hidden': 'true' }, mark),
      h('span', {}, x.title, x.status === 'skip' ? h('small', {}, '건너뜀') : null));
  }));
}

function renderLog() {
  const items = showAllLog ? S.log : S.log.slice(-8);
  $('log').replaceChildren(...items.map((l) => h('li', { class: l.level }, h('time', {}, l.t), h('span', {}, l.msg))));
  $('logToggle').textContent = showAllLog ? '최근만 보기' : '전체 로그 보기';
  if (showAllLog) $('log').scrollTop = $('log').scrollHeight;
}

function renderChat() {
  $('chat').replaceChildren(...S.chat.map((m) => h('div', { class: `msg ${m.role === 'user' ? 'user' : ''} ${m.pending ? 'pending' : ''}` }, m.text)));
  $('chat').scrollTop = $('chat').scrollHeight;
  const pending = S.chat.some((m) => m.pending);
  $('askBtn').disabled = pending;
}

function collectFields(root) {
  const f = {};
  root.querySelectorAll('input[name]').forEach((i) => {
    if (i.type === 'radio') { if (i.checked) f[i.name] = i.value; } else f[i.name] = i.value;
  });
  return f;
}

function buttonsFor(a, root) {
  return h('div', { class: 'btns' }, (a.buttons || []).map((b) => h('button', {
    type: 'button', class: `btn ${b.style || ''}`,
    onclick: async (e) => {
      e.currentTarget.disabled = true;
      await post('/api/answer', { askId: a.id, value: b.value, fields: collectFields(root) });
    },
  }, b.label)));
}

function renderTodo() {
  const a = S.ask;
  const key = [a?.id, S.startedAt, S.finishedAt, S.running].join('|');
  if (key === todoKey) return;
  todoKey = key;
  const box = $('todo');
  box.className = 'todo';
  const kids = [];

  if (!S.startedAt) {
    kids.push(h('span', { class: 'cap' }, '해 주실 일'),
      h('h1', {}, '새 게이트웨이를 준비합니다'),
      h('p', {}, '빈 SD 카드와 카드 리더, 라즈베리파이, 시험 보드(LED 릴레이), Zigbee 동글, 온습도 센서를 준비해 주세요. 전체 40~60분 걸립니다.'),
      h('div', { class: 'btns' }, h('button', { type: 'button', class: 'btn primary', onclick: () => post('/api/start') }, '시작하기')));
  } else if (!a) {
    if (S.finishedAt) kids.push(h('span', { class: 'cap' }, '완료'), h('h1', {}, '준비가 끝났습니다'));
    else kids.push(h('span', { class: 'cap' }, '진행 중'), h('div', { class: 'waiting' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), '다음 단계를 준비하고 있습니다…'),
      !S.running ? h('div', { class: 'btns' }, h('button', { type: 'button', class: 'btn primary', onclick: () => post('/api/start') }, '이어서 하기')) : null);
  } else {
    if (a.kind === 'error') box.classList.add('error');
    kids.push(h('span', { class: 'cap' }, a.kind === 'error' ? '문제가 생겼습니다' : (a.buttons?.length ? '해 주실 일' : '진행 중')));
    kids.push(h('h1', {}, a.title));
    if (a.body) kids.push(h('p', {}, a.body));

    if (a.kind === 'disk') {
      a.disks.forEach((d, i) => kids.push(h('label', { class: 'disk' },
        h('input', { type: 'radio', name: 'disk', value: d.id, checked: i === 0 }),
        h('div', {}, h('b', {}, `${d.media} · ${d.sizeLabel}`),
          h('span', {}, `${d.removable ? '외장 · 이동식' : '외장'} · ${d.id}${d.volumes.length ? ` · 현재 이름 "${d.volumes.join(', ')}"` : ''}`)))));
      kids.push(h('div', { class: 'warn', role: 'alert' }, '이 카드의 내용이 모두 지워집니다. 맞는 카드인지 꼭 확인해 주세요.'));
      kids.push(h('div', { class: 'summary', 'aria-label': '카드에 넣을 설정' },
        (a.summary || []).map(([k, v]) => h('div', {}, h('span', { class: 'cap' }, k), h('span', {}, v)))));
      kids.push(h('p', {}, '"이 카드에 쓰기"를 누르면 맥 관리자 비밀번호 창이 뜹니다. 굽는 데 약 5분 걸립니다.'));
    }
    if (a.kind === 'report') {
      kids.push(h('div', { class: 'results', 'aria-label': '시험 결과' }, Object.entries(S.results).map(([k, r]) =>
        h('div', {}, h('span', { class: r.ok ? 'ok' : 'no' }, r.ok ? '✓' : '✗'), h('span', {}, RESULT_LABELS[k] || k), h('em', {}, r.detail || '')))));
      if (S.reportFile) kids.push(h('p', {}, `보고서를 이 맥에 저장했습니다 · ${S.reportFile} · 모든 릴레이를 끈 상태로 마쳤습니다.`));
    }
    if (a.fields?.length) {
      kids.push(h('div', { class: 'fields' }, a.fields.flatMap((f) => [
        h('label', { for: `f-${f.name}` }, f.label),
        h('input', { id: `f-${f.name}`, name: f.name, type: f.type || 'text', placeholder: f.placeholder || null, autocomplete: 'off' }),
      ])));
    }
    if (a.buttons?.length) kids.push(buttonsFor(a, box));
    else kids.push(h('div', { class: 'waiting' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), '진행 중입니다. 이 창을 닫지 마세요.'));
    if (a.canAskClaude) {
      kids.push(h('div', { class: 'btns' }, h('button', {
        type: 'button', class: 'btn link',
        onclick: () => post('/api/claude', { question: '방금 이 단계가 왜 실패했는지, 원인과 제가 할 일을 알려 주세요.' }),
      }, 'Claude에게 원인 찾기')));
    }
  }
  box.replaceChildren(...kids);
}

function render() {
  renderHeader();
  renderSteps();
  renderTodo();
  renderLog();
  renderChat();
}

$('logToggle').addEventListener('click', () => { showAllLog = !showAllLog; renderLog(); });
$('resetBtn').addEventListener('click', async () => {
  if (!confirm('지금 진행을 버리고 처음부터 다시 할까요? (이미 구운 카드·Pi는 그대로입니다)')) return;
  todoKey = '';
  await post('/api/reset');
});
$('askForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('askInput').value.trim();
  if (!q) return;
  $('askInput').value = '';
  await post('/api/claude', { question: q });
});

function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (e) => { S = JSON.parse(e.data); render(); };
  es.onerror = () => { es.close(); setTimeout(connect, 2000); };
}
connect();
setInterval(() => { if (S) renderHeader(); }, 30000);
