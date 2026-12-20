'use strict';
// SD 카드 부트 파티션에 넣을 cloud-init 파일 (Raspberry Pi OS trixie 이후 방식).
// 여기에는 집 Wi-Fi 비밀번호만 들어간다. 운영 비밀(MQTT·부트스트랩 토큰)은 넣지 않고
// 부팅 뒤 SSH 로 보낸다. (카드가 남의 손에 들어가도 운영 비밀은 없다)

const q = (s) => JSON.stringify(String(s)); // YAML 큰따옴표 문자열로도 유효

function userData({ hostname, user, publicKey, timezone = 'Asia/Seoul' }) {
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(hostname)) throw new Error(`잘못된 호스트 이름: ${hostname}`);
  if (!/^ssh-(ed25519|rsa) [A-Za-z0-9+/=]+( \S+)?$/.test(publicKey.trim())) throw new Error('SSH 공개키 형식이 아닙니다.');
  return [
    '#cloud-config',
    `hostname: ${q(hostname)}`,
    'manage_etc_hosts: true',
    `timezone: ${q(timezone)}`,
    'enable_ssh: true',
    'ssh_pwauth: false',          // 비밀번호 로그인 끔 — 키로만
    'disable_root: true',
    'users:',
    `  - name: ${q(user)}`,
    '    groups: [users, adm, dialout, netdev, video, plugdev, input, gpio, sudo]',
    '    shell: /bin/bash',
    '    lock_passwd: true',
    '    sudo: "ALL=(ALL) NOPASSWD:ALL"',
    '    ssh_authorized_keys:',
    `      - ${q(publicKey.trim())}`,
    'runcmd:',
    '  - [systemctl, enable, --now, ssh]',
    '',
  ].join('\n');
}

function networkConfig({ wifiSsid, wifiPassword, recoveryIp, country = 'KR' }) {
  return [
    'network:',
    '  version: 2',
    '  ethernets:',
    '    eth0:',
    // 현장 복구용 고정 주소. 게이트웨이·DNS 없음 → 인터넷 경로는 Wi-Fi 그대로.
    '      dhcp4: false',
    '      optional: true',
    `      addresses: [${q(recoveryIp)}]`,
    '  wifis:',
    '    wlan0:',
    '      dhcp4: true',
    '      optional: true',
    `      regulatory-domain: ${q(country)}`,
    '      access-points:',
    `        ${q(wifiSsid)}:`,
    `          password: ${q(wifiPassword)}`,
    '',
  ].join('\n');
}

function metaData({ hostname }) {
  // 이미지 기본값과 같은 형식(dsmode local). 값이 바뀌면 cloud-init 이 새 장치로 보고 설정을 적용한다.
  return `dsmode: local\ninstance_id: ${q(`smartfarm-${hostname}-${Date.now()}`)}\n`;
}

module.exports = { userData, networkConfig, metaData };
