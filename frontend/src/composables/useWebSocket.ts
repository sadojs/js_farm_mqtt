import { ref, onUnmounted, readonly } from 'vue'
import { io, Socket } from 'socket.io-client'
import { Capacitor } from '@capacitor/core'
import { useAuthStore } from '../stores/auth.store'
import { useSensorStore } from '../stores/sensor.store'
import { useDeviceStore } from '../stores/device.store'
import { useNotificationStore } from '../stores/notification.store'
import { useAutomationStore } from '../stores/automation.store'

let socket: Socket | null = null

/** 전역 연결 상태 (reactive) */
const _connected = ref(false)
const _reconnecting = ref(false)
const _reconnectAttempts = ref(0)
// 끊긴 시각 — 짧은 재연결(앱 재개·네트워크 blip)엔 '연결 복구' 토스트를 띄우지 않기 위함
let _disconnectedAt = 0
const RECONNECT_TOAST_MIN_MS = 15000

type GpioStatusHandler = (data: { gatewayId: string; slot: string; pin: number; state: boolean; auto?: boolean }) => void
const gpioStatusHandlers = new Set<GpioStatusHandler>()

export function onGpioStatus(fn: GpioStatusHandler) {
  gpioStatusHandlers.add(fn)
  return () => gpioStatusHandlers.delete(fn)
}

// rpi-emergency-failover: 폴백 모드 변경 핸들러
type FallbackModeHandler = (data: {
  gatewayId: string
  mode: 'online' | 'fallback' | 'unknown'
  modeChangedAt: string
}) => void
const fallbackModeHandlers = new Set<FallbackModeHandler>()
export function onFallbackModeChanged(fn: FallbackModeHandler) {
  fallbackModeHandlers.add(fn)
  return () => fallbackModeHandlers.delete(fn)
}

// 비상 정지 유지 상태 변경
type EmergencyStateHandler = (data: { gatewayId: string; active: boolean; piConfirmed: boolean; [k: string]: unknown }) => void
const emergencyStateHandlers = new Set<EmergencyStateHandler>()
export function onEmergencyState(fn: EmergencyStateHandler) {
  emergencyStateHandlers.add(fn)
  return () => emergencyStateHandlers.delete(fn)
}

type FallbackEventHandler = (data: {
  gatewayId: string
  eventType: string
  payload: Record<string, unknown>
  occurredAt: string
}) => void
const fallbackEventHandlers = new Set<FallbackEventHandler>()
export function onFallbackEvent(fn: FallbackEventHandler) {
  fallbackEventHandlers.add(fn)
  return () => fallbackEventHandlers.delete(fn)
}

// 고온 무대기 강제열림 상태 (구역 단위) 핸들러
type HighTempOverrideHandler = (data: {
  groupId: string
  active: boolean
  temperature?: number | null
  threshold?: number | null
}) => void
const highTempOverrideHandlers = new Set<HighTempOverrideHandler>()
export function onHighTempOverride(fn: HighTempOverrideHandler) {
  highTempOverrideHandlers.add(fn)
  return () => highTempOverrideHandlers.delete(fn)
}

// 룰 충돌(같은 장치를 반대로 제어하는 두 룰) — 사용자에게 한쪽을 비활성화할지 묻는 팝업
export interface RuleConflictPayload {
  id: string
  deviceKey: string
  deviceName: string
  winner: { ruleId: string; name: string; want: string; priority: number }
  loser: { ruleId: string; name: string; want: string; priority: number }
  createdAt: string
}
type AutomationConflictHandler = (data: RuleConflictPayload) => void
const automationConflictHandlers = new Set<AutomationConflictHandler>()
export function onAutomationConflict(fn: AutomationConflictHandler) {
  automationConflictHandlers.add(fn)
  return () => automationConflictHandlers.delete(fn)
}

export const socketStatus = readonly({
  connected: _connected,
  reconnecting: _reconnecting,
  reconnectAttempts: _reconnectAttempts,
})

export function useWebSocket() {
  const authStore = useAuthStore()

  function connect() {
    if (socket?.connected) return

    // 프로덕션(nginx 8443)에선 같은 오리진 → nginx가 /socket.io/를 백엔드로 프록시.
    const wsUrl = import.meta.env.VITE_WS_URL || (import.meta.env.PROD ? window.location.origin : 'http://localhost:3100')
    socket = io(wsUrl, {
      auth: { token: authStore.accessToken },
      transports: ['websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 30000,
      timeout: 10000,
    })

    socket.on('connect', () => {
      _connected.value = true
      _reconnecting.value = false
      _reconnectAttempts.value = 0
    })

    socket.on('disconnect', (reason) => {
      _connected.value = false
      _disconnectedAt = Date.now()
      // 서버 측 종료가 아니면 자동 재연결
      if (reason === 'io server disconnect') {
        // 서버가 강제 종료한 경우 → 토큰 갱신 후 재연결 시도
        setTimeout(() => {
          if (authStore.accessToken) {
            socket!.auth = { token: authStore.accessToken }
            socket!.connect()
          }
        }, 2000)
      }
    })

    socket.io.on('reconnect_attempt', (attempt) => {
      _reconnecting.value = true
      _reconnectAttempts.value = attempt
    })

    socket.io.on('reconnect', () => {
      _connected.value = true
      _reconnecting.value = false
      _reconnectAttempts.value = 0
      // 짧은 끊김(앱 재개·모바일 네트워크 전환)엔 조용히. 장시간 끊김 복구만 안내.
      // 네이티브 앱은 백그라운드 전환마다 소켓이 끊겨 재개 시 매번 뜨므로, 앱에선 표시하지 않는다.
      const downMs = _disconnectedAt ? Date.now() - _disconnectedAt : 0
      if (!Capacitor.isNativePlatform() && downMs >= RECONNECT_TOAST_MIN_MS) {
        useNotificationStore().success('연결 복구', '서버와 다시 연결되었습니다.')
      }
      _disconnectedAt = 0
    })

    socket.io.on('reconnect_failed', () => {
      _reconnecting.value = false
      const notificationStore = useNotificationStore()
      notificationStore.error('연결 실패', '서버와 연결할 수 없습니다. 페이지를 새로고침 해주세요.')
    })

    socket.on('connect_error', (err) => {
      _connected.value = false
      console.warn('WebSocket 연결 오류:', err.message)
    })

    // 센서 데이터 실시간 업데이트
    socket.on('sensor:update', (data) => {
      const sensorStore = useSensorStore()
      sensorStore.updateSensorRealtimeData(data.deviceId, data)

      const deviceStore = useDeviceStore()
      deviceStore.updateSensorData(data.deviceId, data.sensorType, data.value)
    })

    // 장치 온라인 상태 변경
    socket.on('device:status', (data) => {
      const deviceStore = useDeviceStore()
      deviceStore.updateDeviceStatus(data.deviceId, data.online)
    })

    // 룰이 발행한 GPIO 토글 → device 카드 실시간 갱신
    socket.on('device:switch-update', (data: {
      deviceId: string;
      switchState: boolean | null;
      switchStates?: Record<string, boolean> | null;
      online?: boolean;
      commandUnconfirmed?: { at: string; on: boolean } | null;
    }) => {
      const deviceStore = useDeviceStore()
      const dev = deviceStore.devices.find(d => d.id === data.deviceId)
      if (dev) {
        // 명령 미반영 표시 (명령 확인 결과가 담긴 갱신에만 들어 있다)
        if ('commandUnconfirmed' in data) (dev as any).commandUnconfirmed = data.commandUnconfirmed ?? null
        if (data.switchState !== null && data.switchState !== undefined) {
          (dev as any).switchState = data.switchState
        }
        if (data.switchStates) {
          (dev as any).switchStates = { ...((dev as any).switchStates ?? {}), ...data.switchStates }
        }
        if (typeof data.online === 'boolean') (dev as any).online = data.online
      }
    })

    // device-replacement: 장치 교체 완료 — device store 새로고침 + 알림
    socket.on('device:replaced', (data: {
      deviceId: string
      oldIeee: string
      newIeee: string
      preservedRules: number
      pairedDeviceId?: string | null
      childrenIds?: string[]
    }) => {
      const deviceStore = useDeviceStore()
      // 영향 받은 device들 재로드
      deviceStore.fetchDevices().catch(() => undefined)
      const notificationStore = useNotificationStore()
      notificationStore.info(
        '장치 교체 완료',
        `자동제어 규칙 ${data.preservedRules}개가 보존되었습니다.`,
      )
    })

    // 자동화 실행 알림
    socket.on('automation:executed', (data) => {
      const notificationStore = useNotificationStore()
      if (data.success) {
        notificationStore.info('자동 제어 실행', `규칙 "${data.ruleName}" 이 실행되었습니다.`)
      } else {
        notificationStore.warning('자동 제어 실행 실패', `규칙 "${data.ruleName}" 실행에 실패했습니다.`)
      }
    })

    // 관수 시작/종료 실시간 이벤트
    socket.on('irrigation:started', (data) => {
      const automationStore = useAutomationStore()
      const status = automationStore.irrigationStatus.find(
        s => s.tuyaDeviceId === data.tuyaDeviceId
      )
      if (status) {
        status.isRunning = true
        status.runningRule = {
          ruleId: data.ruleId,
          ruleName: data.ruleName,
          startedAt: data.startedAt,
          estimatedEndAt: data.estimatedEndAt,
        }
      }
    })

    socket.on('irrigation:stopped', (data) => {
      const automationStore = useAutomationStore()
      const status = automationStore.irrigationStatus.find(
        s => s.tuyaDeviceId === data.tuyaDeviceId
      )
      if (status) {
        status.isRunning = false
        status.runningRule = undefined
      }
    })

    // GPIO 핀 상태 (admin 핀 테스트 피드백)
    socket.on('gpio:status', (data: { gatewayId: string; slot: string; pin: number; state: boolean; auto?: boolean }) => {
      gpioStatusHandlers.forEach(fn => fn(data))
    })

    // rpi-emergency-failover: 폴백 모드 변경
    socket.on('fallback:mode-changed', (data: Parameters<FallbackModeHandler>[0]) => {
      fallbackModeHandlers.forEach(fn => fn(data))
    })
    socket.on('fallback:event', (data: Parameters<FallbackEventHandler>[0]) => {
      fallbackEventHandlers.forEach(fn => fn(data))
    })
    socket.on('emergency:state', (data: Parameters<EmergencyStateHandler>[0]) => {
      emergencyStateHandlers.forEach(fn => fn(data))
    })

    // 고온 무대기 강제열림 상태 (구역 단위)
    socket.on('high-temp:override', (data: Parameters<HighTempOverrideHandler>[0]) => {
      highTempOverrideHandlers.forEach(fn => fn(data))
    })

    // 룰 충돌 팝업
    socket.on('automation:conflict', (data: RuleConflictPayload) => {
      automationConflictHandlers.forEach(fn => fn(data))
    })

    // 일반 알림
    socket.on('notification:new', (data) => {
      const notificationStore = useNotificationStore()
      notificationStore.add(data.type || 'info', data.title, data.message, undefined, data.ack)
    })
  }

  function disconnect() {
    socket?.disconnect()
    socket = null
    _connected.value = false
    _reconnecting.value = false
    _reconnectAttempts.value = 0
  }

  function subscribe(channel: string, id: string) {
    socket?.emit(`subscribe:${channel}`, { [`${channel}Id`]: id })
  }

  function unsubscribe(channel: string) {
    socket?.emit('unsubscribe', { channel })
  }

  function on(event: string, handler: (...args: any[]) => void) {
    socket?.on(event, handler)
  }

  function off(event: string, handler: (...args: any[]) => void) {
    socket?.off(event, handler)
  }

  onUnmounted(() => {
    // Component-level cleanup is not needed for global socket
  })

  return {
    connected: socketStatus.connected,
    reconnecting: socketStatus.reconnecting,
    reconnectAttempts: socketStatus.reconnectAttempts,
    connect,
    disconnect,
    subscribe,
    unsubscribe,
    on,
    off,
  }
}
