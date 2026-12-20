'use strict';
// SD 카드 찾기 — 외장·물리 디스크 중 64GB 이하만. 맥 내장 디스크는 절대 목록에 넣지 않는다.
const { execFileSync } = require('child_process');
const { MAX_DISK_BYTES } = require('./config');

function plistJson(args) {
  const [verb, ...rest] = args;
  const xml = execFileSync('diskutil', [verb, '-plist', ...rest], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const json = execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8' });
  return JSON.parse(json);
}

/** 판정만 따로 (테스트용) */
function isCandidate(info) {
  if (!info) return false;
  if (info.Internal !== false) return false;           // 내장(또는 알 수 없음) 디스크 제외
  if (info.VirtualOrPhysical === 'Virtual') return false; // 디스크 이미지 등 (카드 리더는 Unknown 으로 나오기도 함)
  if (!info.WholeDisk) return false;
  const size = Number(info.TotalSize || info.Size || 0);
  if (!(size > 0) || size > MAX_DISK_BYTES) return false;
  if (!/^disk\d+$/.test(info.DeviceIdentifier || '')) return false;
  return true;
}

function listCandidates() {
  let ids = [];
  try {
    ids = plistJson(['list', 'external', 'physical']).WholeDisks || [];
  } catch { return []; }
  const out = [];
  for (const id of ids) {
    let info;
    try { info = plistJson(['info', id]); } catch { continue; }
    if (!isCandidate(info)) continue;
    const parts = [];
    try {
      const l = plistJson(['list', id]);
      for (const d of l.AllDisksAndPartitions || []) {
        for (const p of d.Partitions || []) if (p.VolumeName) parts.push(p.VolumeName);
      }
    } catch { /* 무시 */ }
    out.push({
      id,
      sizeBytes: Number(info.TotalSize || info.Size),
      sizeLabel: `${Math.round(Number(info.TotalSize || info.Size) / 1e9)} GB`,
      media: info.MediaName || info.IORegistryEntryName || '외장 디스크',
      removable: !!(info.Removable || info.RemovableMedia || info.Ejectable),
      volumes: parts,
    });
  }
  return out;
}

/** 쓰기 직전 다시 확인 — 그 사이 다른 디스크로 바뀌었으면 거부 */
function recheck(id, sizeBytes) {
  const now = listCandidates().find((d) => d.id === id);
  if (!now) throw new Error(`${id} 를 다시 찾지 못했습니다. 카드를 다시 꽂고 처음부터 해 주세요.`);
  if (now.sizeBytes !== sizeBytes) throw new Error(`${id} 의 크기가 바뀌었습니다. 다른 카드로 보입니다.`);
  return now;
}

module.exports = { listCandidates, isCandidate, recheck };
