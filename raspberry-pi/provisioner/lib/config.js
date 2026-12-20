'use strict';
// 게이트웨이 준비 도우미 — 고정 설정. 이 맥(127.0.0.1)에서만 돈다.
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

module.exports = {
  PORT: Number(process.env.PROVISIONER_PORT) || 5199,
  HOST: '127.0.0.1',
  REPO_PI_DIR: path.resolve(ROOT, '..'),            // raspberry-pi/
  REPO_ROOT: path.resolve(ROOT, '..', '..'),
  STATE_DIR: path.join(ROOT, 'state'),             // 진행 상태 (git 제외)
  REPORT_DIR: path.join(ROOT, 'reports'),          // 장치별 결과 (git 제외)
  CACHE_DIR: path.join(os.homedir(), '.cache', 'smartfarm-pi'),
  SECRETS_DIR: path.join(os.homedir(), 'secrets'),
  HOME_WIFI_FILE: path.join(os.homedir(), 'secrets', 'home-wifi.json'),
  SSH_KEY: path.join(os.homedir(), '.ssh', 'smartfarm_pi_provision'),
  IMAGE_LATEST_URL: 'https://downloads.raspberrypi.com/raspios_lite_arm64_latest',
  PI_USER: 'smartfarm',
  SERVER_HOST: process.env.PROVISION_SERVER_HOST || 'urifarm.com',
  RECOVERY_IP: '192.168.100.100/24',
  MAX_DISK_BYTES: 64 * 1024 ** 3,                  // 이보다 큰 디스크는 SD 카드로 보지 않는다
  // 시험 보드 릴레이 핀(BCM). 앞의 두 개는 개폐기 열림/닫힘 쌍으로 인터록 시험에 쓴다.
  TEST_PINS: (process.env.PROVISION_TEST_PINS || '17,27,22,23,24,25,5,6')
    .split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n)),
};
