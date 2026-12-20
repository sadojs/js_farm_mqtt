'use strict';
// Raspberry Pi OS Lite 64bit 최신 이미지를 받아 둔다(체크섬 확인). 이미 있으면 재사용.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CACHE_DIR, IMAGE_LATEST_URL } = require('./config');

async function resolveLatest() {
  const res = await fetch(IMAGE_LATEST_URL, { method: 'HEAD', redirect: 'manual' });
  const loc = res.headers.get('location');
  if (!loc || !/\.img\.xz$/.test(loc)) throw new Error('최신 이미지 주소를 찾지 못했습니다.');
  return loc;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/** 받아 둔 이미지 중 체크섬이 맞는 가장 최근 것 */
async function cachedImage() {
  if (!fs.existsSync(CACHE_DIR)) return null;
  const imgs = fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith('.img.xz')).sort();
  for (const f of imgs.reverse()) {
    const sumFile = path.join(CACHE_DIR, `${f}.sha256`);
    if (!fs.existsSync(sumFile)) continue;
    const want = fs.readFileSync(sumFile, 'utf8').trim().split(/\s+/)[0];
    if (want && (await sha256File(path.join(CACHE_DIR, f))) === want) return path.join(CACHE_DIR, f);
  }
  return null;
}

async function ensureImage(log) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  let url;
  try { url = await resolveLatest(); } catch (e) {
    const c = await cachedImage();
    if (c) { log(`최신 주소 확인 실패 — 받아 둔 이미지 사용: ${path.basename(c)}`); return c; }
    throw e;
  }
  const name = path.basename(url);
  const file = path.join(CACHE_DIR, name);
  const sumFile = `${file}.sha256`;
  if (!fs.existsSync(sumFile)) {
    const r = await fetch(`${url}.sha256`);
    if (!r.ok) throw new Error('체크섬 파일을 받지 못했습니다.');
    fs.writeFileSync(sumFile, await r.text());
  }
  const want = fs.readFileSync(sumFile, 'utf8').trim().split(/\s+/)[0];
  if (fs.existsSync(file) && (await sha256File(file)) === want) {
    log(`이미지 재사용: ${name}`);
    return file;
  }
  log(`이미지 받는 중: ${name} (처음 한 번, 약 500MB)`);
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`이미지 다운로드 실패 (HTTP ${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  const tmp = `${file}.part`;
  const out = fs.createWriteStream(tmp);
  let got = 0; let lastPct = -10;
  for await (const chunk of r.body) {
    out.write(chunk);
    got += chunk.length;
    const pct = total ? Math.floor((got / total) * 100) : 0;
    if (pct >= lastPct + 10) { lastPct = pct; log(`이미지 받는 중 ${pct}%`); }
  }
  await new Promise((res) => out.end(res));
  if ((await sha256File(tmp)) !== want) { fs.unlinkSync(tmp); throw new Error('이미지 체크섬이 맞지 않습니다. 다시 시도해 주세요.'); }
  fs.renameSync(tmp, file);
  log('이미지 체크섬 확인');
  return file;
}

module.exports = { ensureImage, cachedImage, sha256File };
