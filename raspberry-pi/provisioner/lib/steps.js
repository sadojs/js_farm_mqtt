'use strict';
// 게이트웨이 준비 9단계. 각 단계는 정해진 명령만 실행한다(판단이 필요할 때만 화면의 Claude 도우미 사용).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const disk = require('./disk');
const image = require('./image');
const cloud = require('./cloudinit');
const { flash } = require('./flash');
const pi = require('./pi');
const secrets = require('./secrets');

const SRC = `/home/${cfg.PI_USER}/smartfarm-src`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const host = (s) => `${s.state.hostname}.local`;

function parseLastJson(out) {
  const lines = String(out).trim().split('\n').reverse();
  for (const l of lines) { try { return JSON.parse(l); } catch { /* 다음 줄 */ } }
  return null;
}

async function selftest(s, args, timeoutMs = 60000) {
  const r = await pi.run(host(s), `sudo node ${SRC}/scripts/pi-selftest.js ${args}`, { timeoutMs });
  const j = parseLastJson(r.out);
  if (!j) throw new Error(`시험 스크립트 응답 없음: ${r.out.trim().slice(-200)}`);
  return j;
}

const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
async function sudo(s, command, opts = {}) {
  return pi.run(host(s), `sudo bash -c ${shq(command)}`, opts);
}

const steps = {
  // 1. SD 카드 확인 (+ 처음 한 번 집 Wi-Fi)
  async disk(s) {
    secrets.prodCredentials(); // 운영 비밀 파일이 있는지 먼저 확인 (값은 보지 않음)
    while (!secrets.homeWifi()) {
      const { promise } = s.ask({
        kind: 'form', title: '집 Wi-Fi를 알려 주세요 (처음 한 번)',
        body: '시험하는 동안 Pi가 붙을 집 Wi-Fi입니다. 이 맥의 ~/secrets/home-wifi.json 에만 저장합니다.',
        fields: [
          { name: 'ssid', label: '집 Wi-Fi 이름', type: 'text' },
          { name: 'password', label: '비밀번호', type: 'password' },
        ],
        buttons: [{ value: 'save', label: '저장', style: 'primary' }],
      });
      const { value, fields } = await promise;
      if (value === '__reset') return;
      try { secrets.saveHomeWifi(fields.ssid?.trim(), fields.password); s.log('집 Wi-Fi 저장'); } catch (e) { s.log(e.message, 'error'); }
    }

    for (;;) {
      let found = disk.listCandidates();
      if (found.length === 0) {
        const { id, promise } = s.ask({
          title: 'SD 카드를 맥에 꽂아 주세요',
          body: '카드 리더에 꽂으면 자동으로 찾습니다.',
          buttons: [{ value: 'rescan', label: '꽂았어요' }],
        });
        const poll = setInterval(() => { if (disk.listCandidates().length) s.resolveAsk(id, 'found'); }, 3000);
        const { value } = await promise;
        clearInterval(poll);
        if (value === '__reset') return;
        found = disk.listCandidates();
        if (found.length === 0) continue;
      }
      s.log(`SD 카드 찾음: ${found.map((d) => `${d.id} ${d.sizeLabel}`).join(', ')}`);
      const { promise } = s.ask({
        kind: 'disk', title: '이 SD 카드에 쓸까요?',
        body: '맥 내장 디스크와 64 GB보다 큰 디스크는 목록에서 뺐습니다. 이 카드의 내용은 모두 지워집니다.',
        disks: found,
        summary: [
          ['운영체제', 'Raspberry Pi OS Lite 64bit (최신)'],
          ['집 Wi-Fi', '저장된 값 사용'],
          ['연결할 서버', `운영 서버 (${cfg.SERVER_HOST})`],
          ['유선 복구 주소', cfg.RECOVERY_IP.split('/')[0]],
          ['접속 방식', 'SSH 키만 (비밀번호 로그인 꺼짐)'],
          ['구역 배정', '안 함 — 현장에서 웹으로'],
        ],
        buttons: [
          { value: 'write', label: '이 카드에 쓰기', style: 'primary' },
          { value: 'rescan', label: '다시 찾기' },
        ],
      });
      const { value, fields } = await promise;
      if (value === '__reset') return;
      if (value !== 'write') continue;
      const pick = found.find((d) => d.id === fields.disk) || (found.length === 1 ? found[0] : null);
      if (!pick) { s.log('카드를 골라 주세요.', 'warn'); continue; }
      s.state.disk = pick;
      s.log(`선택: ${pick.id} · ${pick.media} · ${pick.sizeLabel}`);
      return;
    }
  },

  // 2. OS 굽기 + cloud-init 넣기
  async flash(s) {
    s.notice('잠시 기다려 주세요', '이미지를 준비하고 있습니다. 곧 맥 관리자 비밀번호 창이 뜹니다.');
    const img = await image.ensureImage((m) => s.log(m));
    if (!s.state.hostname) s.state.hostname = `sfpi-${crypto.randomBytes(2).toString('hex')}`;
    const publicKey = pi.ensureKey();
    const wifi = secrets.homeWifi();
    disk.recheck(s.state.disk.id, s.state.disk.sizeBytes);
    const files = {
      'user-data': cloud.userData({ hostname: s.state.hostname, user: cfg.PI_USER, publicKey }),
      'network-config': cloud.networkConfig({ wifiSsid: wifi.ssid, wifiPassword: wifi.password, recoveryIp: cfg.RECOVERY_IP }),
      'meta-data': cloud.metaData({ hostname: s.state.hostname }),
    };
    s.notice('맥 관리자 비밀번호를 입력해 주세요', '비밀번호 창이 뜹니다. 입력하면 카드를 굽습니다(약 5분). 카드를 빼지 마세요.');
    s.log(`굽기 시작: ${path.basename(img)} → ${s.state.disk.id} (임시 이름 ${s.state.hostname})`);
    await flash({ diskId: s.state.disk.id, imagePath: img, files });
    s.log('굽기 완료, 첫 부팅 설정 넣음, 카드 꺼냄');
  },

  // 3. 사람이 옮긴다
  async connect(s) {
    const { promise } = s.ask({
      title: 'SD 카드를 Pi에 꽂고 전원을 연결해 주세요',
      body: '맥에서 카드를 빼서 Pi에 꽂고, 시험 보드·Zigbee 동글·온습도 센서를 연결한 뒤 전원을 꽂아 주세요. 실제 개폐기·관수 장비는 연결하지 마세요.',
      buttons: [{ value: 'ok', label: '연결했어요', style: 'primary' }],
    });
    const { value } = await promise;
    if (value === '__reset') return;
  },

  // 4. 접속 → 코드 복사 → setup.sh → 서버 등록
  async install(s) {
    const h = host(s);
    s.notice('기다려 주세요', `Pi가 켜지고 집 Wi-Fi에 붙기를 기다립니다(${h}). 첫 부팅은 3~5분 걸립니다.`);
    s.log(`${h} 접속 대기`);
    const up = await pi.waitFor(() => pi.reachable(h), { timeoutMs: 15 * 60000, intervalMs: 10000, shouldStop: () => s.stopRequested });
    if (!up) throw new Error(`${h} 에 15분 동안 접속하지 못했습니다. 전원·Wi-Fi(집 Wi-Fi 이름·비밀번호)를 확인해 주세요.`);
    s.log('Pi 접속됨');
    await pi.run(h, 'cloud-init status --wait >/dev/null 2>&1; true', { timeoutMs: 15 * 60000 });

    s.notice('기다려 주세요', '프로그램을 설치하고 있습니다(10~20분). 전원을 뽑지 마세요.');
    s.log('코드 복사');
    await pi.rsync(h, cfg.REPO_PI_DIR, SRC);

    const c = secrets.prodCredentials();
    const mask = secrets.masker();
    s.log('setup.sh 실행 (운영 서버 연결 설정)');
    // 비밀 값은 stdin 으로만 보낸다
    const script = [
      'set -e',
      `cd ${SRC}`,
      'export GATEWAY_ID=lgw-default',
      `export SERVER_IP=${JSON.stringify(cfg.SERVER_HOST)}`,
      `export MQTT_USER=${JSON.stringify(c.mqttUser)}`,
      `export MQTT_PASSWORD=${JSON.stringify(c.mqttPassword)}`,
      'bash setup.sh --noninteractive',
    ].join('\n');
    const r = await pi.run(h, 'sudo bash -s', {
      input: script, timeoutMs: 45 * 60000,
      onLine: (l) => { if (/\[(INFO|WARN|ERROR)\]|━━━|✅/.test(l)) s.log(mask(l.replace(/\x1b\[[0-9;]*m/g, '')), /ERROR/.test(l) ? 'error' : 'info'); },
    });
    if (r.code !== 0) throw new Error(`설치 스크립트가 실패했습니다(종료 코드 ${r.code}). ${mask(r.out.trim().split('\n').slice(-3).join(' / '))}`);

    s.log('서버 등록 (부트스트랩 토큰은 SSH로만 전달)');
    await pi.run(h, "sudo sh -c 'umask 077; mkdir -p /etc/smartfarm; cat > /etc/smartfarm/bootstrap.token'", { input: c.bootstrapToken });
    await sudo(s, 'systemctl start first-boot-init.service', { timeoutMs: 10 * 60000 });
    const done = await pi.run(h, 'test -f /var/lib/smartfarm/.first-boot-done && cat /etc/smartfarm/gateway-id');
    if (done.code !== 0) {
      const tail = await sudo(s, 'tail -n 5 /var/log/smart-farm/first-boot-init.log');
      throw new Error(`운영 서버 등록에 실패했습니다. ${mask(tail.out.trim().split('\n').join(' / '))}`);
    }
    await sudo(s, 'rm -f /etc/smartfarm/bootstrap.token');
    s.state.gatewayId = done.out.trim();
    s.result('install', true, `${s.state.gatewayId} (구역 미배정)`);
    s.log(`서버 등록 완료: ${s.state.gatewayId} (구역 미배정)`);
  },

  // 5. 센서
  async sensor(s) {
    const h = host(s);
    for (;;) {
      const z = await pi.run(h, 'systemctl is-active zigbee2mqtt');
      if (z.out.trim() === 'active') break;
      const { value } = await s.ask({
        title: 'Zigbee 동글을 꽂아 주세요',
        body: 'Zigbee 프로그램이 동글을 찾지 못했습니다. USB 동글을 꽂고 아래 버튼을 눌러 주세요.',
        buttons: [{ value: 'ok', label: '꽂았어요', style: 'primary' }, { value: 'skip', label: '센서 없이 건너뛰기' }],
      }).promise;
      if (value === '__reset') return;
      if (value === 'skip') { s.result('sensor', false, '건너뜀'); return 'skip'; }
      await sudo(s, 'systemctl restart zigbee2mqtt');
      await sleep(5000);
    }
    const { id, promise } = s.ask({
      title: '센서의 페어링 버튼을 5초 동안 눌러 주세요',
      body: '센서를 Pi 가까이 두고 버튼을 길게 누르면 불빛이 깜박입니다. 3분 동안 기다립니다.',
      buttons: [{ value: 'skip', label: '센서 없이 건너뛰기' }],
    });
    s.log('페어링 허용 (3분), 센서 값 기다림');
    const test = selftest(s, 'sensor --permit --timeout 180', 200000).then((j) => ({ value: 'result', j }));
    const winner = await Promise.race([test, promise]);
    s.resolveAsk(id, 'done');
    if (winner.value === '__reset') return;
    if (winner.value === 'skip') { s.result('sensor', false, '건너뜀'); return 'skip'; }
    const j = winner.j;
    if (!j.ok) throw new Error('3분 동안 센서 값이 오지 않았습니다. 센서 배터리와 페어링 방법을 확인해 주세요.');
    const val = [j.temperature != null ? `${j.temperature}℃` : null, j.humidity != null ? `${j.humidity}%` : null].filter(Boolean).join(' · ');
    s.log(`센서 수신 확인 — ${j.device} ${val}`);
    s.result('sensor', true, val);
  },

  // 6. 릴레이 + 인터록
  async relay(s) {
    const pins = cfg.TEST_PINS;
    for (;;) {
      s.notice('시험 보드를 봐 주세요', `릴레이 ${pins.length}개를 1번부터 차례로 1.5초씩 켰다 끕니다.`);
      s.log(`모든 릴레이 끔 → 차례로 켜기 (BCM ${pins.join(', ')})`);
      await selftest(s, `alloff ${pins.join(' ')}`);
      const seq = await selftest(s, `relay-seq ${pins.join(' ')}`, 120000);
      const bad = (seq.results || []).filter((r) => !r.on || !r.autoOff).map((r) => r.pin);
      if (!seq.ok) throw new Error(`릴레이 응답이 없는 핀: ${bad.join(', ') || '알 수 없음'} (gpio-agent 확인 필요)`);
      s.log('릴레이 켜고 끄기 응답 확인');
      const il = await selftest(s, `interlock ${pins[0]} ${pins[1]}`);
      if (!il.ok) throw new Error(`개폐기 인터록 실패: ${pins[1]}번을 켤 때 ${pins[0]}번이 먼저 꺼지지 않았습니다.`);
      s.log(`인터록 확인 — ${pins[1]} 켤 때 ${pins[0]} 먼저 꺼짐`);
      const { value } = await s.ask({
        title: `시험 보드의 LED 1~${pins.length}번이 차례로 켜졌나요?`,
        body: `마지막에 1·2번(개폐기 열림·닫힘)이 동시에 켜지지 않는 것도 확인했습니다.`,
        buttons: [
          { value: 'yes', label: '켜졌어요', style: 'primary' },
          { value: 'no', label: '안 켜졌어요' },
          { value: 'again', label: '한 번 더 켜 보기', style: 'link' },
        ],
      }).promise;
      if (value === '__reset') return;
      if (value === 'again') continue;
      if (value === 'no') throw new Error('프로그램은 릴레이를 켰다고 응답했지만 LED가 켜지지 않았습니다. 시험 보드 배선(핀 번호·전원·active-low)을 확인해 주세요.');
      s.result('relay', true, `${pins.length}개 · 인터록 정상`);
      return;
    }
  },

  // 7. 비상 정지 + 단독 운전 전환
  async fallback(s) {
    const h = host(s);
    s.notice('기다려 주세요', '비상 정지 잠금과 단독 운전 전환을 시험합니다. 서버 연결을 잠시 끊기 때문에 6~8분 걸립니다.');
    const em = await selftest(s, `emergency ${cfg.TEST_PINS[0]}`);
    if (!em.ok) throw new Error('비상 정지 잠금 중에 켜기 명령이 거부되지 않았습니다.');
    s.log('비상 정지 잠금 — 켜기 명령 거부 확인');
    s.result('emergency', true, '명령 거부 확인');

    const ipr = await pi.run(h, `getent ahostsv4 ${cfg.SERVER_HOST} | awk 'NR==1{print $1}'`);
    const ip = ipr.out.trim();
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) throw new Error('서버 주소를 찾지 못했습니다.');
    const since = (await pi.run(h, 'date "+%Y-%m-%d %H:%M:%S"')).out.trim();
    const seen = async (word) => {
      const r = await sudo(s, `journalctl -u fallback-engine --since '${since}' --no-pager | grep -c '모드 전환: ${word}'`);
      return Number(r.out.trim()) > 0;
    };
    // 안전장치: 도우미가 멈춰도 15분 뒤 연결은 저절로 돌아온다
    await sudo(s, `ip route replace blackhole ${ip} && systemd-run --on-active=900 --unit=sfpi-unblock-${Date.now()} /usr/sbin/ip route del blackhole ${ip}`);
    s.log('서버 연결 끊음 — 단독 운전 전환 기다림 (최대 8분)');
    const t0 = Date.now();
    let fell = false;
    try {
      fell = await pi.waitFor(() => seen('fallback'), { timeoutMs: 8 * 60000, intervalMs: 15000, shouldStop: () => s.stopRequested });
    } finally {
      await sudo(s, `ip route del blackhole ${ip} 2>/dev/null; true`);
    }
    if (!fell) throw new Error('서버가 끊긴 지 8분이 지나도 단독 운전으로 바뀌지 않았습니다(fallback-engine 로그 확인 필요).');
    const secs = Math.round((Date.now() - t0) / 1000);
    s.log(`단독 운전 전환 확인 (${secs}초) — 서버 연결 복구, 온라인 복귀 기다림`);
    const back = await pi.waitFor(() => seen('online'), { timeoutMs: 6 * 60000, intervalMs: 15000, shouldStop: () => s.stopRequested });
    if (!back) throw new Error('서버 연결을 되살렸지만 6분 안에 온라인으로 돌아오지 않았습니다.');
    s.log('온라인 복귀 확인');
    s.result('fallback', true, `서버 끊고 ${secs}초 뒤 전환, 복귀 확인`);
  },

  // 8. 전원 껐다 켜기
  async reboot(s) {
    const h = host(s);
    s.notice('Pi 전원을 뽑았다가 10초 뒤 다시 꽂아 주세요', '꺼졌다 켜지는 것을 자동으로 확인합니다.');
    const down = await pi.waitFor(async () => !(await pi.reachable(h)), { timeoutMs: 10 * 60000, intervalMs: 4000, shouldStop: () => s.stopRequested });
    if (!down) throw new Error('10분 동안 전원이 꺼지는 것을 보지 못했습니다.');
    const t0 = Date.now();
    s.log('꺼짐 확인 — 다시 켜지기 기다림');
    s.notice('기다려 주세요', '다시 켜지고 서버에 붙는지 확인합니다.');
    const up = await pi.waitFor(() => pi.reachable(h), { timeoutMs: 10 * 60000, intervalMs: 5000, shouldStop: () => s.stopRequested });
    if (!up) throw new Error('다시 켠 뒤 10분 동안 접속되지 않았습니다.');
    const secs = Math.round((Date.now() - t0) / 1000);
    s.log(`다시 접속 (${Math.floor(secs / 60)}분 ${secs % 60}초)`);
    await sleep(20000);

    const svcs = ['zigbee2mqtt', 'config-agent', 'gpio-agent', 'fallback-engine', 'reverse-ssh-tunnel'];
    const st = await pi.run(h, `for s in ${svcs.join(' ')}; do echo "$s $(systemctl is-active $s)"; done`);
    const dead = st.out.trim().split('\n').filter((l) => !/ active$/.test(l)).map((l) => l.split(' ')[0]);
    if (dead.length) throw new Error(`다시 켠 뒤 멈춘 프로그램: ${dead.join(', ')}`);

    const synced = await pi.waitFor(async () => (await pi.run(h, 'timedatectl show -p NTPSynchronized --value')).out.trim() === 'yes', { timeoutMs: 3 * 60000, intervalMs: 10000 });
    if (!synced) throw new Error('시간 동기화가 되지 않았습니다(인터넷·NTP 확인).');
    s.result('time', true, '시간 동기화됨');

    const rec = await sudo(s, `grep -rls '${cfg.RECOVERY_IP.split('/')[0]}' /etc/netplan /etc/NetworkManager/system-connections /run/NetworkManager/system-connections 2>/dev/null | head -1`);
    if (!rec.out.trim()) throw new Error('유선 복구 주소(192.168.100.100) 설정을 찾지 못했습니다.');
    s.result('recovery', true, `${cfg.RECOVERY_IP.split('/')[0]} 설정됨`);

    const pw = await sudo(s, "sshd -T 2>/dev/null | awk '/^passwordauthentication/{print $2}'");
    if (pw.out.trim() !== 'no') throw new Error('SSH 비밀번호 로그인이 켜져 있습니다.');
    s.result('reboot', true, `재연결 ${Math.floor(secs / 60)}분 ${secs % 60}초, 프로그램 ${svcs.length}개 정상`);
  },

  // 9. 정리 + 보고서 + 현장 Wi-Fi(선택)
  async report(s) {
    try { await selftest(s, `alloff ${cfg.TEST_PINS.join(' ')}`); s.log('모든 릴레이 끈 상태로 마침'); } catch (e) { s.log(`릴레이 끄기 실패: ${e.message}`, 'warn'); }
    const file = writeReport(s);
    s.state.reportFile = path.relative(cfg.REPO_ROOT, file);
    s.log(`보고서 저장: ${s.state.reportFile}`);

    for (;;) {
      const { value, fields } = await s.ask({
        kind: 'report', title: '현장 Wi-Fi 미리 넣기 (선택)',
        body: '집 Wi-Fi는 그대로 두고 현장 Wi-Fi를 추가만 합니다. 나중에 스마트팜 웹에서 바꿀 수도 있습니다.',
        fields: [
          { name: 'ssid', label: '현장 Wi-Fi 이름', type: 'text', placeholder: '[현장 Wi-Fi 이름]' },
          { name: 'password', label: '비밀번호', type: 'password' },
          { name: 'hostname', label: '게이트웨이 이름', type: 'text', placeholder: '예: farm-house1' },
        ],
        buttons: [{ value: 'save', label: 'Pi에 저장', style: 'primary' }, { value: 'skip', label: '건너뛰기' }],
      }).promise;
      if (value === '__reset') return;
      if (value === 'skip') break;
      try {
        await applyField(s, fields);
        break;
      } catch (e) { s.log(e.message, 'error'); }
    }
    const { value } = await s.ask({
      kind: 'final', title: '전원을 뽑고 Pi에 이름 스티커를 붙여 주세요',
      body: `${s.state.gatewayId || s.state.hostname} — 현장에서 전원을 켠 뒤 스마트팜 웹에서 구역을 배정하면 끝입니다.`,
      buttons: [{ value: 'next', label: '다음 Pi 준비하기' }],
    }).promise;
    if (value === 'next') s.state.nextRequested = true;
  },
};

async function applyField(s, f) {
  const ssid = (f.ssid || '').trim();
  const pw = f.password || '';
  const name = (f.hostname || '').trim();
  if (!ssid && !name) throw new Error('현장 Wi-Fi 이름이나 게이트웨이 이름 중 하나는 넣어 주세요.');
  if (ssid) {
    if (ssid.length > 32 || pw.length < 8 || pw.length > 63 || /[\r\n]/.test(ssid + pw)) throw new Error('Wi-Fi 이름(32자 이하)·비밀번호(8~63자)를 확인해 주세요.');
    const r = await pi.run(host(s),
      `sudo bash -c 'read -r S; read -r P; nmcli connection delete field-wifi >/dev/null 2>&1; nmcli connection add type wifi ifname wlan0 con-name field-wifi ssid "$S" wifi-sec.key-mgmt wpa-psk wifi-sec.psk "$P" connection.autoconnect yes >/dev/null && echo OK'`,
      { input: `${ssid}\n${pw}\n` });
    if (!r.out.includes('OK')) throw new Error('현장 Wi-Fi 저장에 실패했습니다.');
    s.log(`현장 Wi-Fi 추가: ${ssid} (집 Wi-Fi 유지)`);
    s.result('fieldWifi', true, ssid);
  }
  if (name) {
    if (!/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(name)) throw new Error('게이트웨이 이름은 영어 소문자·숫자·- 만 쓸 수 있습니다.');
    const r = await sudo(s, `bash ${SRC}/scripts/apply-hostname.sh ${name}`);
    if (!/"ok":true/.test(r.out)) throw new Error(`이름 변경 실패: ${r.out.trim().slice(-150)}`);
    s.state.hostname = name;
    s.log(`게이트웨이 이름 변경: ${name}`);
    s.result('hostname', true, name);
  }
  writeReport(s);
}

const RESULT_LABELS = {
  install: '설치 완료·서버 등록', time: '시간 동기화', sensor: '센서 수신', relay: '릴레이·개폐기 인터록',
  emergency: '비상 정지 잠금', fallback: '단독 운전 전환', reboot: '재부팅 후 재연결', recovery: '유선 복구 주소',
  fieldWifi: '현장 Wi-Fi', hostname: '게이트웨이 이름',
};

function writeReport(s) {
  fs.mkdirSync(cfg.REPORT_DIR, { recursive: true });
  const id = s.state.gatewayId || s.state.hostname || s.state.id;
  const base = path.join(cfg.REPORT_DIR, id);
  const data = {
    gatewayId: s.state.gatewayId, hostname: s.state.hostname, startedAt: s.state.startedAt,
    finishedAt: new Date().toISOString(), server: cfg.SERVER_HOST, testPins: cfg.TEST_PINS, results: s.state.results,
  };
  fs.writeFileSync(`${base}.json`, JSON.stringify(data, null, 2));
  const rows = Object.entries(s.state.results).map(([k, r]) => `| ${r.ok ? '✓' : '✗'} | ${RESULT_LABELS[k] || k} | ${r.detail || ''} |`);
  fs.writeFileSync(`${base}.md`, [
    `# 게이트웨이 준비 결과 — ${id}`, '',
    `- 시작 ${s.state.startedAt} · 끝 ${data.finishedAt}`,
    `- 임시 이름 ${s.state.hostname} · 서버 ${cfg.SERVER_HOST} · 시험 핀 ${cfg.TEST_PINS.join(', ')}`, '',
    '| | 시험 | 결과 |', '|---|---|---|', ...rows, '',
  ].join('\n'));
  return `${base}.md`;
}

module.exports = { steps, writeReport, RESULT_LABELS, parseLastJson };
