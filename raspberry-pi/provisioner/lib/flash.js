'use strict';
// SD 카드 굽기 — macOS 관리자 비밀번호 창(osascript)으로 한 번만 권한을 받는다.
// 비밀번호는 이 프로그램을 거치지 않는다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync } = require('child_process');

function findXz() {
  for (const p of ['/opt/homebrew/bin/xz', '/usr/local/bin/xz', '/usr/bin/xz']) if (fs.existsSync(p)) return p;
  try { return execFileSync('which', ['xz'], { encoding: 'utf8' }).trim(); } catch { /* 없음 */ }
  throw new Error('xz 가 없습니다. 터미널에서 `brew install xz` 를 실행해 주세요.');
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** 관리자 권한으로 돌릴 스크립트 (테스트용으로 분리) */
function buildScript({ diskId, imagePath, cloudDir, xz }) {
  if (!/^disk\d+$/.test(diskId)) throw new Error(`잘못된 디스크: ${diskId}`);
  return [
    '#!/bin/bash',
    'set -euo pipefail',
    `DISK=/dev/${diskId}`,
    `RDISK=/dev/r${diskId}`,
    'diskutil unmountDisk force "$DISK"',
    `${shq(xz)} -dc ${shq(imagePath)} | dd of="$RDISK" bs=4m`,
    'sync',
    'sleep 2',
    'diskutil mountDisk "$DISK" >/dev/null 2>&1 || true',
    'MP=""',
    'for i in $(seq 1 20); do',
    `  MP=$(diskutil info -plist "\${DISK}s1" | plutil -extract MountPoint raw -o - - 2>/dev/null || true)`,
    '  [ -n "$MP" ] && [ -d "$MP" ] && break',
    '  sleep 1',
    'done',
    '[ -n "$MP" ] || { echo "ERR 부트 파티션을 찾지 못했습니다"; exit 3; }',
    `cp ${shq(path.join(cloudDir, 'user-data'))} ${shq(path.join(cloudDir, 'network-config'))} ${shq(path.join(cloudDir, 'meta-data'))} "$MP"/`,
    'touch "$MP/ssh"', // 예전 방식의 SSH 켜기 표시도 함께
    'sync',
    'for f in user-data network-config meta-data; do [ -s "$MP/$f" ] || { echo "ERR $f 복사 실패"; exit 4; }; done',
    'diskutil eject "$DISK" >/dev/null',
    'echo OK',
    '',
  ].join('\n');
}

/** 카드 굽기 + cloud-init 파일 넣기 + 꺼내기. 사용자가 비밀번호 창을 취소하면 오류. */
function flash({ diskId, imagePath, files }) {
  const xz = findXz();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sfpi-'));
  fs.chmodSync(work, 0o700);
  try {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(work, name), text, { mode: 0o644 });
    const script = path.join(work, 'flash.sh');
    fs.writeFileSync(script, buildScript({ diskId, imagePath, cloudDir: work, xz }), { mode: 0o700 });
    const apple = `do shell script ${JSON.stringify(`/bin/bash ${shq(script)} 2>&1`)} with prompt "SD 카드에 라즈베리파이 OS를 굽습니다." with administrator privileges`;
    return new Promise((resolve, reject) => {
      execFile('osascript', ['-e', apple], { maxBuffer: 4 * 1024 * 1024, timeout: 30 * 60 * 1000 }, (err, stdout, stderr) => {
        fs.rmSync(work, { recursive: true, force: true }); // Wi-Fi 비밀번호가 든 임시 파일 삭제
        const out = `${stdout || ''}${stderr || ''}`;
        if (err) {
          if (/-128|User canceled|사용자가 취소/.test(out + err.message)) return reject(new Error('관리자 비밀번호 창을 취소했습니다.'));
          return reject(new Error(`굽기 실패: ${out.trim().split('\n').slice(-3).join(' / ') || err.message}`));
        }
        if (!/\bOK\s*$/.test(out.trim())) return reject(new Error(`굽기 확인 실패: ${out.trim().slice(-200)}`));
        resolve();
      });
    });
  } catch (e) {
    fs.rmSync(work, { recursive: true, force: true });
    throw e;
  }
}

module.exports = { flash, buildScript, findXz };
