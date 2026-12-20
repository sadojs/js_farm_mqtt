import { useDeviceStore } from '../stores/device.store'
import { useAutomationStore } from '../stores/automation.store'

/**
 * 구역 장치 상태를 한 곳에서 판정한다 — 대시보드 구역 현황·상황판이 같은 기준을 쓰도록.
 * (화면마다 따로 계산하다 "관수 중"·"연결 끊김"이 서로 다르게 나오던 문제 방지)
 *
 * - 연결이 끊긴 장치는 켜짐 여부를 알 수 없으므로 "연결 끊김"
 * - 관수 중 = 실제 관수 진행 중이거나 구역 밸브(zone_*)가 열려 있을 때만
 *   (원격제어·B접점은 평소에도 켜져 있을 수 있어 근거가 아니다)
 */

export interface DeviceTile {
  id: string
  name: string
  kind: 'opener' | 'fan' | 'irrigation'
  state: string
  active: boolean
  offline: boolean
}

export function useZoneStatus() {
  const deviceStore = useDeviceStore()
  const automationStore = useAutomationStore()

  const live = (id: string): any => deviceStore.devices.find((d) => d.id === id)
  const isOnline = (d: any) => (live(d.id) ?? d).online !== false

  function irrigationRunning(d: any): boolean {
    if (automationStore.getDeviceIrrigationStatus(d.id)?.isRunning) return true
    const l: any = live(d.id) ?? d
    const mapping = deviceStore.getEffectiveMapping(l) as Record<string, string>
    return Object.entries(mapping).some(([key, code]) => key.startsWith('zone_') && l.switchStates?.[code] === true)
  }

  /** 구역의 개폐기(쌍 하나 = 타일 하나), 팬, 관수 */
  function tilesOf(devices: any[] = []): DeviceTile[] {
    const out: DeviceTile[] = []
    const seen = new Set<string>()
    for (const d of devices) {
      if (d.equipmentType !== 'opener_open' || seen.has(d.id)) continue
      seen.add(d.id)
      const close = devices.find((x) => x.id === d.pairedDeviceId)
      const offline = !isOnline(d) && (!close || !isOnline(close))
      const o = isOnline(d) && !!(live(d.id)?.switchState ?? d.switchState)
      const c = close ? isOnline(close) && !!(live(close.id)?.switchState ?? close.switchState) : false
      out.push({
        id: d.id, kind: 'opener', name: d.openerGroupName || d.name, offline,
        active: o || c,
        state: offline ? '연결 끊김' : o ? '열림 동작 중' : c ? '닫힘 동작 중' : '멈춤',
      })
    }
    for (const d of devices) {
      if (d.equipmentType !== 'fan' && d.equipmentType !== 'irrigation') continue
      const kind = d.equipmentType as 'fan' | 'irrigation'
      if (!isOnline(d)) { out.push({ id: d.id, kind, name: d.name, state: '연결 끊김', active: false, offline: true }); continue }
      if (kind === 'irrigation') {
        const on = irrigationRunning(d)
        out.push({ id: d.id, kind, name: d.name, state: on ? '관수 중' : '관수 대기', active: on, offline: false })
      } else {
        const on = !!(live(d.id)?.switchState ?? d.switchState)
        out.push({ id: d.id, kind, name: d.name, state: on ? '가동 중' : '정지', active: on, offline: false })
      }
    }
    return out
  }

  return { tilesOf, isOnline, irrigationRunning }
}
