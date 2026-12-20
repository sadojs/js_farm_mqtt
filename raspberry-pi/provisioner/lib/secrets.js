'use strict';
// 비밀 값 읽기 — 값은 로그·화면·Claude 에 절대 내보내지 않는다.
const fs = require('fs');
const path = require('path');
const { SECRETS_DIR, HOME_WIFI_FILE } = require('./config');

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** ~/secrets/prod-credentials-*.txt 중 가장 최근 파일에서 MQTT·부트스트랩 값 */
function prodCredentials() {
  const files = fs.existsSync(SECRETS_DIR)
    ? fs.readdirSync(SECRETS_DIR).filter((f) => /^prod-credentials-.*\.txt$/.test(f)).sort()
    : [];
  if (files.length === 0) throw new Error('~/secrets/prod-credentials-*.txt 파일이 없습니다.');
  const env = parseEnv(fs.readFileSync(path.join(SECRETS_DIR, files[files.length - 1]), 'utf8'));
  const need = ['MQTT_USERNAME', 'MQTT_PASSWORD', 'BOOTSTRAP_TOKEN'];
  const missing = need.filter((k) => !env[k]);
  if (missing.length) throw new Error(`운영 비밀 파일에 ${missing.join(', ')} 값이 없습니다.`);
  return { mqttUser: env.MQTT_USERNAME, mqttPassword: env.MQTT_PASSWORD, bootstrapToken: env.BOOTSTRAP_TOKEN };
}

function homeWifi() {
  if (!fs.existsSync(HOME_WIFI_FILE)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(HOME_WIFI_FILE, 'utf8'));
    return j.ssid && j.password ? { ssid: String(j.ssid), password: String(j.password) } : null;
  } catch { return null; }
}

function saveHomeWifi(ssid, password) {
  if (!ssid || ssid.length > 32) throw new Error('Wi-Fi 이름은 1~32자입니다.');
  if (!password || password.length < 8 || password.length > 63) throw new Error('Wi-Fi 비밀번호는 8~63자입니다.');
  if (/[\r\n]/.test(ssid + password)) throw new Error('줄바꿈은 쓸 수 없습니다.');
  fs.mkdirSync(SECRETS_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(HOME_WIFI_FILE, JSON.stringify({ ssid, password }) + '\n', { mode: 0o600 });
}

/** 로그에 비밀 값이 섞여 나오면 가린다 */
function masker() {
  const values = [];
  try { const c = prodCredentials(); values.push(c.mqttPassword, c.bootstrapToken); } catch { /* 없음 */ }
  const w = homeWifi(); if (w) values.push(w.password);
  return (text) => values.reduce((t, v) => (v && v.length >= 4 ? t.split(v).join('***') : t), String(text));
}

module.exports = { parseEnv, prodCredentials, homeWifi, saveHomeWifi, masker };
