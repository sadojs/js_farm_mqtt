'use strict';
// 진행 상태 + 단계 실행기. 상태는 state/current.json 에 저장해 도우미를 껐다 켜도 이어 간다.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { STATE_DIR } = require('./config');

const STEP_DEFS = [
  { key: 'disk', title: 'SD 카드 확인' },
  { key: 'flash', title: 'OS 굽기·설정 넣기' },
  { key: 'connect', title: 'Pi에 꽂고 전원 연결' },
  { key: 'install', title: '자동 설치 (10~20분)' },
  { key: 'sensor', title: '센서 수신 시험', skippable: true },
  { key: 'relay', title: '릴레이·인터록 시험', skippable: true },
  { key: 'fallback', title: '단독 운전·비상 정지', skippable: true },
  { key: 'reboot', title: '재부팅 시험', skippable: true },
  { key: 'report', title: '결과·현장 준비' },
];

const FILE = path.join(STATE_DIR, 'current.json');

class Session {
  constructor(onChange) {
    this.onChange = onChange;
    this.waiters = new Map(); // askId -> resolve
    this.running = false;
    this.stopRequested = false;
    this.state = this.load();
  }

  fresh() {
    return {
      id: crypto.randomBytes(4).toString('hex'),
      startedAt: null, finishedAt: null,
      hostname: null, gatewayId: null, disk: null,
      current: 0,
      steps: STEP_DEFS.map((d) => ({ key: d.key, title: d.title, status: 'wait', note: '' })),
      log: [], ask: null, busy: '', error: null, results: {}, chat: [], claudeSession: null,
    };
  }

  load() {
    try {
      const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      s.ask = null; // 기다리던 질문은 이어 하기 때 다시 만든다
      s.busy = '';
      return s;
    } catch { return this.fresh(); }
  }

  save() {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(this.state, null, 2));
    this.onChange?.();
  }

  log(msg, level = 'info') {
    const t = new Date().toLocaleTimeString('ko-KR', { hour12: false });
    this.state.log.push({ t, msg: String(msg), level });
    if (this.state.log.length > 400) this.state.log.splice(0, this.state.log.length - 400);
    this.save();
  }

  /** 사용자에게 할 일을 보여 주고 답을 기다린다. buttons 가 없으면 안내만(기다리지 않음). */
  ask(spec) {
    const id = crypto.randomBytes(4).toString('hex');
    this.state.ask = { id, kind: 'buttons', buttons: [], ...spec };
    this.save();
    if (!spec.buttons || spec.buttons.length === 0) return { id, promise: null };
    const promise = new Promise((resolve) => this.waiters.set(id, resolve));
    return { id, promise };
  }

  notice(title, body) { this.ask({ title, body, buttons: [] }); }

  answer(askId, value, fields = {}) {
    const w = this.waiters.get(askId);
    if (!w) return false;
    this.waiters.delete(askId);
    if (this.state.ask?.id === askId) this.state.ask = null;
    this.save();
    w({ value, fields });
    return true;
  }

  /** 프로그램이 질문을 대신 닫는다 (예: 카드를 꽂아서 자동으로 찾은 경우) */
  resolveAsk(askId, value) { return this.answer(askId, value, {}); }

  setStep(i, status, note) {
    const s = this.state.steps[i];
    s.status = status;
    if (note != null) s.note = note;
    this.save();
  }

  result(key, ok, detail) {
    this.state.results[key] = { ok, detail };
    this.save();
  }

  reset() {
    for (const [, w] of this.waiters) w({ value: '__reset' });
    this.waiters.clear();
    this.stopRequested = true;
    this.state = this.fresh();
    this.save();
  }

  /** steps: key -> async (ctx) => void | 'skip' */
  async run(steps) {
    if (this.running) return;
    this.running = true;
    this.stopRequested = false;
    const sessionId = this.state.id;
    if (!this.state.startedAt) { this.state.startedAt = new Date().toISOString(); this.save(); }
    try {
      while (this.state.current < STEP_DEFS.length) {
        if (this.stopRequested || this.state.id !== sessionId) return;
        const i = this.state.current;
        const def = STEP_DEFS[i];
        this.setStep(i, 'run');
        this.state.error = null;
        try {
          const r = await steps[def.key](this);
          if (this.state.id !== sessionId) return;
          this.state.ask = null;
          this.setStep(i, r === 'skip' ? 'skip' : 'done');
          this.state.current = i + 1;
          this.save();
        } catch (e) {
          if (this.state.id !== sessionId || this.stopRequested) return;
          this.state.error = { step: def.key, message: e.message };
          this.log(`${def.title} 실패: ${e.message}`, 'error');
          this.setStep(i, 'fail', e.message);
          const buttons = [{ value: 'retry', label: '다시 시도', style: 'primary' }];
          if (def.skippable) buttons.push({ value: 'skip', label: '이 시험 건너뛰기' });
          const { promise } = this.ask({
            kind: 'error', title: `${def.title}에서 문제가 생겼습니다`, body: e.message, buttons, canAskClaude: true,
          });
          const { value } = await promise;
          if (value === '__reset') return;
          if (value === 'skip') {
            this.result(def.key, false, `건너뜀: ${e.message}`);
            this.setStep(i, 'skip');
            this.state.current = i + 1;
            this.save();
          }
          // retry: 같은 단계를 다시
        }
      }
      this.state.finishedAt = new Date().toISOString();
      this.save();
    } finally {
      this.running = false;
    }
  }
}

module.exports = { Session, STEP_DEFS };
