#!/usr/bin/env node
'use strict';
// ============================================================
// pi-selftest.js — 게이트웨이 준비 도우미가 Pi 위에서 돌리는 기본 기능 시험.
// root 로 실행 (gpio-agent.env 를 읽어야 함). 결과는 마지막 줄에 JSON 한 줄.
//
//   relay-seq <pin...>            핀을 차례로 1.5초씩 켰다 끔 (자동 OFF 확인)
//   interlock <a> <b>             a 켠 상태에서 b 를 켜면 a 가 먼저 꺼지는지
//   emergency <pin>               비상 정지 잠금 중 ON 명령이 거부되는지 (잠금은 끝나면 원래대로)
//   alloff <pin...>               모두 끔
//   sensor [--permit] [--timeout N]  센서 값 수신 (온도/습도), --permit 은 페어링 허용
// ============================================================
const fs = require('fs');
const path = require('path');

const MQTT_PATHS = ['/opt/smart-farm/gpio-agent/node_modules/mqtt', '/opt/smart-farm/config-agent/node_modules/mqtt'];
const mqtt = require(MQTT_PATHS.find((p) => fs.existsSync(p)) || 'mqtt');

const env = {};
for (const line of fs.readFileSync('/etc/smartfarm/gpio-agent.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}
const GW = (fs.existsSync('/etc/smartfarm/gateway-id') ? fs.readFileSync('/etc/smartfarm/gateway-id', 'utf8').trim() : '') || env.GATEWAY_ID;
const LATCH = '/var/lib/smartfarm/fallback/emergency.json';
const T_RELAY = `farm/${GW}/gpio/relay`;
const T_STATUS = `farm/${GW}/gpio/status`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = (obj) => { console.log(JSON.stringify(obj)); process.exit(obj.ok ? 0 : 1); };

function connect() {
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(env.MQTT_SERVER, {
      username: env.MQTT_USERNAME, password: env.MQTT_PASSWORD,
      clientId: `selftest-${GW}-${process.pid}`, connectTimeout: 10000, reconnectPeriod: 0,
    });
    c.once('connect', () => resolve(c));
    c.once('error', reject);
    setTimeout(() => reject(new Error('MQTT 연결 시간 초과')), 12000);
  });
}

async function withStatus(fn) {
  const c = await connect();
  const seen = [];
  await new Promise((r) => c.subscribe(T_STATUS, { qos: 1 }, r));
  c.on('message', (t, p) => { if (t === T_STATUS) { try { seen.push({ at: Date.now(), ...JSON.parse(p.toString()) }); } catch { /* 무시 */ } } });
  const send = (msg) => new Promise((r) => c.publish(T_RELAY, JSON.stringify({ slot: 'selftest', ...msg }), { qos: 1 }, r));
  try { return await fn({ send, seen }); } finally { c.end(true); }
}

async function relaySeq(pins) {
  return withStatus(async ({ send, seen }) => {
    const results = [];
    for (const pin of pins) {
      const from = seen.length;
      await send({ pin, state: true, durationMs: 1500, requestId: `st-${pin}` });
      await sleep(2300);
      const mine = seen.slice(from).filter((s) => s.pin === pin);
      results.push({
        pin,
        on: mine.some((s) => s.state === true),
        autoOff: mine.some((s) => s.state === false),
      });
    }
    return { ok: results.every((r) => r.on && r.autoOff), results };
  });
}

async function interlock(a, b) {
  return withStatus(async ({ send, seen }) => {
    await send({ pin: a, state: false });
    await send({ pin: b, state: false });
    await sleep(500);
    const from = seen.length;
    await send({ pin: a, state: true, durationMs: 6000, interlockPin: b });
    await sleep(800);
    await send({ pin: b, state: true, durationMs: 1500, interlockPin: a });
    await sleep(2000);
    const ev = seen.slice(from);
    const aOffIdx = ev.findIndex((s) => s.pin === a && s.state === false);
    const bOnIdx = ev.findIndex((s) => s.pin === b && s.state === true);
    await send({ pin: a, state: false });
    await send({ pin: b, state: false });
    return { ok: aOffIdx >= 0 && bOnIdx >= 0 && aOffIdx < bOnIdx, aOffBeforeB: aOffIdx >= 0 && aOffIdx < bOnIdx };
  });
}

async function emergency(pin) {
  const existed = fs.existsSync(LATCH);
  if (!existed) {
    fs.mkdirSync(path.dirname(LATCH), { recursive: true });
    fs.writeFileSync(LATCH, JSON.stringify({ latched: true, by: 'selftest', at: new Date().toISOString() }));
  }
  try {
    return await withStatus(async ({ send, seen }) => {
      const from = seen.length;
      await send({ pin, state: true, durationMs: 1000, requestId: 'st-emergency' });
      await sleep(1500);
      const mine = seen.slice(from).filter((s) => s.pin === pin);
      const rejected = mine.some((s) => s.rejected === 'emergency-latched');
      const turnedOn = mine.some((s) => s.state === true);
      return { ok: rejected && !turnedOn, rejected, turnedOn };
    });
  } finally {
    if (!existed) fs.rmSync(LATCH, { force: true });
  }
}

async function alloff(pins) {
  return withStatus(async ({ send }) => {
    for (const pin of pins) await send({ pin, state: false });
    await sleep(500);
    return { ok: true, pins };
  });
}

async function sensor(permit, timeoutSec) {
  const c = await connect();
  try {
    const base = `farm/${GW}/z2m`;
    await new Promise((r) => c.subscribe(`${base}/+`, { qos: 0 }, r));
    if (permit) c.publish(`${base}/bridge/request/permit_join`, JSON.stringify({ time: Math.min(254, timeoutSec) }));
    const got = await new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), timeoutSec * 1000);
      c.on('message', (topic, p) => {
        const name = topic.slice(base.length + 1);
        if (name.startsWith('bridge')) return;
        try {
          const j = JSON.parse(p.toString());
          if (typeof j.temperature === 'number' || typeof j.humidity === 'number') {
            clearTimeout(t);
            resolve({ device: name, temperature: j.temperature ?? null, humidity: j.humidity ?? null });
          }
        } catch { /* 무시 */ }
      });
    });
    if (permit) c.publish(`${base}/bridge/request/permit_join`, JSON.stringify({ time: 0 }));
    return got ? { ok: true, ...got } : { ok: false, reason: 'timeout' };
  } finally { c.end(true); }
}

(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const nums = rest.filter((x) => /^\d+$/.test(x)).map(Number);
  try {
    if (cmd === 'relay-seq') return done(await relaySeq(nums));
    if (cmd === 'interlock') return done(await interlock(nums[0], nums[1]));
    if (cmd === 'emergency') return done(await emergency(nums[0]));
    if (cmd === 'alloff') return done(await alloff(nums));
    if (cmd === 'sensor') {
      const ti = rest.indexOf('--timeout');
      return done(await sensor(rest.includes('--permit'), ti >= 0 ? Number(rest[ti + 1]) : 180));
    }
    done({ ok: false, reason: `알 수 없는 명령: ${cmd}` });
  } catch (e) {
    done({ ok: false, reason: e.message });
  }
})();
