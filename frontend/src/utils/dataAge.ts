// 센서 값의 나이 — "방금 / n분 전 / n시간 전". 오래된 값은 회색으로 보여 죽은 센서 값을 믿지 않게 한다.
// 기준은 자동제어가 값을 쓰지 않는 시간(20분)과 같다.
export const STALE_MIN = 20

export function ageMinutes(iso: string | Date | null | undefined, now = Date.now()): number | null {
  if (!iso) return null
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return null
  return Math.max(0, Math.floor((now - t) / 60_000))
}

export function ageLabel(iso: string | Date | null | undefined, now = Date.now()): string {
  const m = ageMinutes(iso, now)
  if (m == null) return '수신 시각 모름'
  if (m < 1) return '방금'
  if (m < 60) return `${m}분 전`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}시간 전`
  return `${Math.floor(h / 24)}일 전`
}

export function isStale(iso: string | Date | null | undefined, now = Date.now()): boolean {
  const m = ageMinutes(iso, now)
  return m == null || m >= STALE_MIN
}
