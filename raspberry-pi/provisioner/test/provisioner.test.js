'use strict';
const test = require('node:test');
const assert = require('node:assert');
const cloud = require('../lib/cloudinit');
const { isCandidate } = require('../lib/disk');
const { buildScript } = require('../lib/flash');
const { parseEnv } = require('../lib/secrets');
const { parseLastJson } = require('../lib/steps');

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleKeyOnlyForTest smartfarm-provision';

test('user-data: 키로만 접속, 비밀번호 로그인 끔, 호스트 이름', () => {
  const t = cloud.userData({ hostname: 'sfpi-1a2b', user: 'smartfarm', publicKey: KEY });
  assert.match(t, /^#cloud-config\n/);
  assert.match(t, /ssh_pwauth: false/);
  assert.match(t, /lock_passwd: true/);
  assert.match(t, /hostname: "sfpi-1a2b"/);
  assert.ok(t.includes(JSON.stringify(KEY)));
  assert.match(t, /systemctl, enable, --now, ssh/);
  assert.match(cloud.metaData({ hostname: 'sfpi-1a2b' }), /^dsmode: local\ninstance_id: "smartfarm-sfpi-1a2b-\d+"\n$/);
});

test('user-data: 잘못된 호스트 이름·키 거부', () => {
  assert.throws(() => cloud.userData({ hostname: 'Bad Name', user: 'u', publicKey: KEY }));
  assert.throws(() => cloud.userData({ hostname: 'ok', user: 'u', publicKey: 'not-a-key' }));
});

test('network-config: 유선 복구 주소는 게이트웨이 없이 고정, Wi-Fi 값은 따옴표로 안전하게', () => {
  const t = cloud.networkConfig({ wifiSsid: 'Home "net": #1', wifiPassword: "p@ss: 'x'", recoveryIp: '192.168.100.100/24' });
  assert.match(t, /eth0:\n {6}dhcp4: false/);
  assert.match(t, /addresses: \["192\.168\.100\.100\/24"\]/);
  assert.doesNotMatch(t, /gateway|routes/);
  assert.ok(t.includes(JSON.stringify('Home "net": #1')));
  assert.ok(t.includes(JSON.stringify("p@ss: 'x'")));
  assert.match(t, /regulatory-domain: "KR"/);
});

test('디스크 판정: 내장·가상·큰 디스크·파티션은 제외', () => {
  const base = { DeviceIdentifier: 'disk4', WholeDisk: true, Internal: false, VirtualOrPhysical: 'Physical', TotalSize: 32e9 };
  assert.equal(isCandidate(base), true);
  assert.equal(isCandidate({ ...base, Internal: true }), false);
  assert.equal(isCandidate({ ...base, Internal: undefined }), false);
  assert.equal(isCandidate({ ...base, VirtualOrPhysical: 'Unknown' }), true);
  assert.equal(isCandidate({ ...base, VirtualOrPhysical: 'Virtual' }), false);
  assert.equal(isCandidate({ ...base, TotalSize: 128e9 }), false);
  assert.equal(isCandidate({ ...base, WholeDisk: false }), false);
  assert.equal(isCandidate({ ...base, DeviceIdentifier: 'disk4s1' }), false);
});

test('굽기 스크립트: raw 디스크에 쓰고 cloud-init 복사 확인 후 꺼냄, 잘못된 디스크 거부', () => {
  const s = buildScript({ diskId: 'disk4', imagePath: '/tmp/a b.img.xz', cloudDir: '/tmp/x', xz: '/opt/homebrew/bin/xz' });
  assert.match(s, /RDISK=\/dev\/rdisk4/);
  assert.match(s, /'\/tmp\/a b\.img\.xz'/);
  assert.match(s, /for f in user-data network-config meta-data/);
  assert.match(s, /touch "\$MP\/ssh"/);
  assert.match(s, /diskutil eject/);
  assert.throws(() => buildScript({ diskId: 'disk0; rm -rf /', imagePath: 'x', cloudDir: 'y', xz: 'z' }));
});

test('비밀 파일 파싱', () => {
  const e = parseEnv('MQTT_USERNAME=smartfarm\nMQTT_PASSWORD="a=b"\n# c\nBOOTSTRAP_TOKEN=xyz');
  assert.deepEqual(e, { MQTT_USERNAME: 'smartfarm', MQTT_PASSWORD: 'a=b', BOOTSTRAP_TOKEN: 'xyz' });
});

test('시험 스크립트 응답: 마지막 JSON 줄', () => {
  assert.deepEqual(parseLastJson('log line\n{"ok":true,"x":1}\n'), { ok: true, x: 1 });
  assert.equal(parseLastJson('nothing'), null);
});
