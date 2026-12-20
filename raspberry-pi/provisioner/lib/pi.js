'use strict';
// Pi 와의 SSH 통신. 집 네트워크에서 <hostname>.local 로 접속한다(전용 키, 매번 새 Pi 라 호스트 키 저장 안 함).
const fs = require('fs');
const { spawn, execFileSync } = require('child_process');
const { SSH_KEY, PI_USER } = require('./config');

function ensureKey() {
  if (!fs.existsSync(SSH_KEY)) {
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'smartfarm-provision', '-f', SSH_KEY], { stdio: 'ignore' });
  }
  return fs.readFileSync(`${SSH_KEY}.pub`, 'utf8').trim();
}

const sshOpts = [
  '-i', SSH_KEY,
  '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null',
  '-o', 'LogLevel=ERROR', '-o', 'ConnectTimeout=8', '-o', 'BatchMode=yes',
  '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
];

/** 명령 실행. input 은 stdin 으로(비밀 값은 반드시 이쪽으로 — 명령줄에 넣지 않는다). */
function run(host, command, { input, onLine, timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn('ssh', [...sshOpts, `${PI_USER}@${host}`, command], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let buf = '';
    const feed = (d) => {
      const s = d.toString();
      out += s;
      if (!onLine) return;
      buf += s;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l);
    };
    p.stdout.on('data', feed);
    p.stderr.on('data', feed);
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('close', (code) => {
      clearTimeout(t);
      if (onLine && buf.trim()) onLine(buf);
      resolve({ code: code ?? -1, out });
    });
    if (input != null) p.stdin.end(input); else p.stdin.end();
  });
}

async function reachable(host) {
  const r = await run(host, 'echo ready', { timeoutMs: 15000 });
  return r.code === 0 && r.out.includes('ready');
}

async function waitFor(fn, { timeoutMs, intervalMs = 5000, shouldStop }) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (shouldStop?.()) throw new Error('중단했습니다.');
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

function rsync(host, src, dest) {
  return new Promise((resolve, reject) => {
    const p = spawn('rsync', [
      '-az', '--delete',
      '--exclude', 'node_modules', '--exclude', 'provisioner', '--exclude', '.DS_Store',
      '-e', ['ssh', ...sshOpts].join(' '),
      `${src.replace(/\/?$/, '/')}`, `${PI_USER}@${host}:${dest}`,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`코드 복사 실패: ${err.trim().slice(-200)}`))));
  });
}

module.exports = { ensureKey, run, reachable, waitFor, rsync };
