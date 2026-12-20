<template>
  <div class="board" :class="{ dim: dimNow }">
    <!-- 상단: 구역 탭 + 자동 넘김 조작 -->
    <header class="board-top">
      <nav class="board-tabs" aria-label="구역">
        <button
          v-for="(t, i) in tabs" :key="t.id" type="button"
          class="board-tab" :class="{ on: i === current, issue: t.issue }"
          :aria-pressed="i === current"
          @click="pick(i)"
        >
          <span v-if="t.issue" class="tab-dot" aria-hidden="true"></span>{{ t.name }}
        </button>
      </nav>
      <div class="board-ctrl">
        <button type="button" class="ctrl-btn" :aria-label="rotating ? '자동 넘김 멈추기' : '자동 넘김 시작'" @click="toggleRotate">
          {{ rotating ? '❚❚ 멈춤' : '▶ 자동 넘김' }}
        </button>
        <label class="ctrl-sel">
          <span class="sr-only">넘김 간격</span>
          <select v-model.number="intervalSec" @change="savePrefs">
            <option :value="15">15초</option>
            <option :value="30">30초</option>
            <option :value="60">60초</option>
          </select>
        </label>
        <label class="ctrl-check"><input v-model="dimAtNight" type="checkbox" @change="savePrefs" /> 밤에 어둡게</label>
        <button type="button" class="ctrl-btn" @click="toggleFullscreen">{{ isFullscreen ? '전체 화면 끝' : '전체 화면' }}</button>
      </div>
    </header>
    <div class="board-progress" aria-hidden="true">
      <div class="bar" :style="{ width: rotating ? `${progress * 100}%` : '0%' }"></div>
    </div>
    <p v-if="!rotating && tabs.length > 1" class="pinned-note">자동 넘김이 멈춰 있습니다 — {{ tabs[current]?.name }} 고정</p>

    <p v-if="loading && zones.length === 0" class="board-empty">불러오는 중…</p>
    <p v-else-if="zones.length === 0" class="board-empty">표시할 구역이 없습니다.</p>

    <!-- 전체: 구역 타일 -->
    <section v-else-if="currentTab?.id === ALL" class="all-grid" aria-label="전체 구역">
      <button v-for="z in zoneCards" :key="z.id" type="button" class="all-card" :class="{ issue: z.issue }" @click="pickZone(z.id)">
        <div class="all-head">
          <span class="all-name">{{ z.name }}</span>
          <span v-if="z.issue" class="all-issue">확인 필요</span>
        </div>
        <div v-if="z.temp != null || z.hum != null" class="all-env">
          <span :class="{ stale: z.tempStale }">{{ fmt(z.temp, '℃') }}</span>
          <span :class="{ stale: z.humStale }">{{ fmt(z.hum, '%') }}</span>
        </div>
        <p v-else class="all-none">내부 온습도 측정기 없음</p>
        <div class="all-meta">
          <span v-if="z.tiles === 0" class="muted">제어 장치 없음</span>
          <template v-else>
            <span v-if="z.offline" class="bad">연결 끊김 {{ z.offline }}</span>
            <span v-if="z.running">동작 중 {{ z.running }}</span>
            <span v-if="!z.offline && !z.running">모두 멈춤</span>
          </template>
          <span v-if="z.temp != null" class="muted">{{ z.age }}</span>
        </div>
      </button>
    </section>

    <!-- 구역 하나 -->
    <section v-else-if="zone" class="zone-view" :aria-label="`${zone.name} 상황`">
      <div class="zone-head">
        <h1>{{ zone.name }}</h1>
        <span class="zone-age" :class="{ stale: zoneEnv.tempStale }">{{ zoneEnv.age }}</span>
      </div>

      <div class="env-row">
        <div class="env-big" :class="{ stale: zoneEnv.tempStale }">
          <span class="env-cap">내부 온도</span>
          <b>{{ fmt(zoneEnv.temp, '℃') }}</b>
        </div>
        <div class="env-big" :class="{ stale: zoneEnv.humStale }">
          <span class="env-cap">내부 습도</span>
          <b>{{ fmt(zoneEnv.hum, '%') }}</b>
        </div>
        <div v-if="zoneEnv.outTemp != null" class="env-big small">
          <span class="env-cap">바깥</span>
          <b>{{ fmt(zoneEnv.outTemp, '℃') }}</b>
        </div>
      </div>

      <div class="tile-grid">
        <button v-for="t in zoneTiles" :key="t.id" type="button" class="tile"
          :class="{ on: t.active, off: t.offline }" @click="openStatus(t.id, t.name)">
          <span class="tile-name">{{ t.name }}</span>
          <b class="tile-state">{{ t.state }}</b>
        </button>
        <p v-if="zoneTiles.length === 0" class="muted">이 구역에 제어 장치가 없습니다.</p>
      </div>

      <div class="info-row">
        <div class="info-box">
          <span class="env-cap">오늘 관수 일정</span>
          <p v-if="todaySchedule.length === 0" class="muted">오늘 예정된 관수가 없습니다.</p>
          <ul v-else>
            <li v-for="s in todaySchedule" :key="s.key" :class="{ done: s.done }">
              <b>{{ s.time }}</b> {{ s.name }} <span class="muted">{{ s.done ? '지남' : '예정' }}</span>
            </li>
          </ul>
        </div>
        <div class="info-box">
          <span class="env-cap">최근 경보</span>
          <p v-if="zoneAlerts.length === 0" class="muted">이 구역의 최근 경보가 없습니다.</p>
          <ul v-else>
            <li v-for="n in zoneAlerts" :key="n.id" :class="n.type"><b>{{ n.title }}</b></li>
          </ul>
          <p class="muted env-alert-line">환경 경보: {{ alertSummary }}</p>
        </div>
      </div>
    </section>

    <ControlStatusModal :device-id="statusId" :device-name="statusName" @close="statusId = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useGroupStore } from '../stores/group.store'
import { useDeviceStore } from '../stores/device.store'
import { useAutomationStore } from '../stores/automation.store'
import { useNotificationStore } from '../stores/notification.store'
import { envConfigApi, envAlertsApi, type ResolvedValue, type EnvAlertSettings } from '../api/env-config.api'
import { useZoneStatus } from '../composables/useZoneStatus'
import { ageLabel, isStale } from '../utils/dataAge'
import ControlStatusModal from '../components/devices/ControlStatusModal.vue'

/**
 * 상황판 — 농장 관리자용. 구역(하우스)마다 한 화면씩, 정해진 간격으로 자동으로 넘긴다.
 * 탭을 누르면 그 구역에 고정(자동 넘김 멈춤). 보기 전용 — 장치를 누르면 제어 현황만 보여 준다.
 * 경보·연결 끊김이 있는 구역은 탭에 빨간 점, 자동 넘김 때 두 배 오래 보여 준다.
 * 설정(자동 넘김·간격·밤에 어둡게)은 이 기기에만 저장된다.
 */

const ALL = '__all__'
const groupStore = useGroupStore()
const deviceStore = useDeviceStore()
const automationStore = useAutomationStore()
const notificationStore = useNotificationStore()
const { tilesOf } = useZoneStatus()

const loading = ref(true)
const zones = computed(() => groupStore.iotGroups)
const envByZone = ref<Record<string, Record<string, ResolvedValue>>>({})
const alertsByZone = ref<Record<string, EnvAlertSettings | null>>({})
const now = ref(Date.now())

// ── 기기별 설정 ──
function readPref(key: string, def: string) { try { return localStorage.getItem(key) ?? def } catch { return def } }
const rotating = ref(readPref('sf-board-rotate', '1') === '1')
const intervalSec = ref(Number(readPref('sf-board-interval', '30')) || 30)
const dimAtNight = ref(readPref('sf-board-dim', '0') === '1')
function savePrefs() {
  try {
    localStorage.setItem('sf-board-rotate', rotating.value ? '1' : '0')
    localStorage.setItem('sf-board-interval', String(intervalSec.value))
    localStorage.setItem('sf-board-dim', dimAtNight.value ? '1' : '0')
  } catch { /* 저장 못 해도 동작 */ }
  elapsed.value = 0
}

// ── 구역별 상태 ──
function envOf(id: string) {
  const r = envByZone.value[id] ?? {}
  const t = r.internal_temp
  const h = r.internal_humidity
  return {
    temp: t?.value ?? null, hum: h?.value ?? null,
    outTemp: r.external_temp?.value ?? null,
    tempStale: t?.value != null && isStale(t.updatedAt, now.value),
    humStale: h?.value != null && isStale(h.updatedAt, now.value),
    age: t?.updatedAt ? `측정 ${ageLabel(t.updatedAt, now.value)}` : '측정 시각 모름',
  }
}
function issueOf(z: any) {
  const tiles = tilesOf(z.devices ?? [])
  const e = envOf(z.id)
  return tiles.some((t) => t.offline) || e.tempStale || e.humStale || zoneAlertsOf(z.name).length > 0
}
function zoneAlertsOf(name: string) {
  return notificationStore.centerItems
    .filter((n) => !n.read && (n.type === 'error' || n.type === 'warning') && (n.title.includes(name) || n.message.includes(name)))
    .slice(0, 3)
}

const tabs = computed(() => [
  { id: ALL, name: '전체', issue: zones.value.some(issueOf) },
  ...zones.value.map((z) => ({ id: z.id, name: z.name, issue: issueOf(z) })),
])
const current = ref(0)
const currentTab = computed(() => tabs.value[current.value])
const zone = computed(() => zones.value.find((z) => z.id === currentTab.value?.id) ?? null)
const zoneTiles = computed(() => tilesOf(zone.value?.devices ?? []))
const zoneEnv = computed(() => envOf(zone.value?.id ?? ''))
const zoneAlerts = computed(() => (zone.value ? zoneAlertsOf(zone.value.name) : []))
const alertSummary = computed(() => {
  const a = zone.value ? alertsByZone.value[zone.value.id] : null
  if (!a) return '불러오는 중'
  if (!a.saved) return '꺼져 있음'
  const on = a.items.filter((i) => i.enabled)
  return on.length ? on.map((i) => `${i.label} ${i.threshold}${i.unit}${i.dir === 'low' ? '↓' : '↑'}`).join(' · ') : '모든 항목 꺼짐'
})

const zoneCards = computed(() => zones.value.map((z) => {
  const tiles = tilesOf(z.devices ?? [])
  const e = envOf(z.id)
  return {
    id: z.id, name: z.name, issue: issueOf(z),
    temp: e.temp, hum: e.hum, tempStale: e.tempStale, humStale: e.humStale, age: e.age,
    tiles: tiles.length,
    offline: tiles.filter((t) => t.offline).length,
    running: tiles.filter((t) => t.active).length,
  }
}))

// 오늘 관수 일정 (이 구역 규칙)
const todaySchedule = computed(() => {
  if (!zone.value) return []
  const d = new Date(now.value)
  const day = d.getDay()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const out: { key: string; time: string; name: string; done: boolean }[] = []
  for (const r of automationStore.rules as any[]) {
    if (!r.enabled || r.groupId !== zone.value.id || r.conditions?.type !== 'irrigation') continue
    const list = Array.isArray(r.conditions.schedules) && r.conditions.schedules.length
      ? r.conditions.schedules
      : [{ startTime: r.conditions.startTime, days: r.conditions.schedule?.days ?? [] }]
    for (const s of list) {
      if (!s?.startTime || !(s.days ?? []).includes(day)) continue
      out.push({ key: `${r.id}@${s.startTime}`, time: s.startTime, name: r.name, done: s.startTime < hm })
    }
  }
  return out.sort((a, b) => a.time.localeCompare(b.time))
})

// ── 자동 넘김 ──
const elapsed = ref(0)
const dwellSec = computed(() => intervalSec.value * (currentTab.value?.issue && currentTab.value.id !== ALL ? 2 : 1))
const progress = computed(() => Math.min(1, elapsed.value / dwellSec.value))
let tick: ReturnType<typeof setInterval> | null = null

function pick(i: number) {
  current.value = i
  elapsed.value = 0
  if (rotating.value) { rotating.value = false; savePrefs() } // 탭을 누르면 그 구역에 고정
}
function pickZone(id: string) {
  const i = tabs.value.findIndex((t) => t.id === id)
  if (i >= 0) pick(i)
}
function toggleRotate() {
  rotating.value = !rotating.value
  savePrefs()
}
watch(() => tabs.value.length, (n) => { if (current.value >= n) current.value = 0 })

// ── 밤에 어둡게(19시~6시), 화면 꺼짐 방지, 전체 화면 ──
const dimNow = computed(() => {
  if (!dimAtNight.value) return false
  const h = new Date(now.value).getHours()
  return h >= 19 || h < 6
})
let wakeLock: any = null
async function keepAwake() {
  try { wakeLock = await (navigator as any).wakeLock?.request('screen') } catch { /* 지원 안 함 */ }
}
const isFullscreen = ref(false)
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.()
  else document.documentElement.requestFullscreen?.().catch(() => undefined)
}
function onFs() { isFullscreen.value = !!document.fullscreenElement }
function onVisible() { if (document.visibilityState === 'visible') keepAwake() }

// ── 데이터 ──
async function loadEnv() {
  const ids = zones.value.map((z) => z.id)
  const [envs, alerts] = await Promise.all([
    Promise.all(ids.map((id) => envConfigApi.getResolved(id).then((r) => r.data).catch(() => ({})))),
    Promise.all(ids.map((id) => envAlertsApi.get(id).then((r) => r.data).catch(() => null))),
  ])
  const e: Record<string, Record<string, ResolvedValue>> = {}
  const a: Record<string, EnvAlertSettings | null> = {}
  ids.forEach((id, i) => { e[id] = envs[i] as Record<string, ResolvedValue>; a[id] = alerts[i] })
  envByZone.value = e
  alertsByZone.value = a
}
let refresh: ReturnType<typeof setInterval> | null = null

onMounted(async () => {
  try {
    await Promise.all([
      groupStore.fetchGroups(),
      deviceStore.devices.length ? Promise.resolve() : deviceStore.fetchDevices(),
      automationStore.fetchRules().catch(() => undefined),
      automationStore.fetchIrrigationStatus().catch(() => undefined),
    ])
    await loadEnv()
  } finally {
    loading.value = false
  }
  tick = setInterval(() => {
    now.value = Date.now()
    if (!rotating.value || tabs.value.length < 2) return
    elapsed.value += 1
    if (elapsed.value >= dwellSec.value) {
      elapsed.value = 0
      current.value = (current.value + 1) % tabs.value.length
    }
  }, 1000)
  refresh = setInterval(() => {
    void loadEnv()
    void automationStore.fetchIrrigationStatus().catch(() => undefined)
    void deviceStore.fetchDevices().catch(() => undefined)
  }, 60_000)
  keepAwake()
  document.addEventListener('visibilitychange', onVisible)
  document.addEventListener('fullscreenchange', onFs)
})
onBeforeUnmount(() => {
  if (tick) clearInterval(tick)
  if (refresh) clearInterval(refresh)
  try { wakeLock?.release?.() } catch { /* 무시 */ }
  document.removeEventListener('visibilitychange', onVisible)
  document.removeEventListener('fullscreenchange', onFs)
})

function fmt(v: number | null | undefined, unit: string) {
  return v == null ? '-' : `${Math.round(Number(v) * 10) / 10}${unit}`
}
const statusId = ref<string | null>(null)
const statusName = ref('')
function openStatus(id: string, name: string) { statusName.value = name; statusId.value = id }
</script>

<style scoped>
.board { min-height: 100vh; background: var(--bg-primary); color: var(--text-primary); padding: 12px 16px 24px; box-sizing: border-box; }
.board.dim { filter: brightness(0.55); }

.board-top { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.board-tabs { display: flex; gap: 6px; overflow-x: auto; flex: 1 1 320px; min-width: 0; scrollbar-width: none; padding-bottom: 2px; }
.board-tabs::-webkit-scrollbar { display: none; }
.board-tab {
  flex-shrink: 0; min-height: 44px; padding: 8px 16px; border-radius: 999px; white-space: nowrap;
  border: 1px solid var(--border-color); background: var(--bg-card); color: var(--text-primary);
  font: inherit; font-size: calc(16px * var(--content-scale, 1)); font-weight: 600; cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px;
}
.board-tab.on { background: var(--accent); border-color: var(--accent); color: #fff; }
.board-tab.issue:not(.on) { border-color: var(--danger); }
.tab-dot { width: 9px; height: 9px; border-radius: 50%; background: var(--danger); }
.board-tab.on .tab-dot { background: #fff; }
.board-ctrl { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ctrl-btn, .ctrl-sel select {
  min-height: 40px; padding: 6px 12px; border-radius: 10px; border: 1px solid var(--border-color);
  background: var(--bg-card); color: var(--text-primary); font: inherit; font-size: calc(14px * var(--content-scale, 1)); cursor: pointer;
}
.ctrl-check { display: inline-flex; align-items: center; gap: 6px; font-size: calc(14px * var(--content-scale, 1)); color: var(--text-secondary); }
.board-progress { height: 4px; background: var(--border-light); border-radius: 2px; margin: 10px 0 4px; overflow: hidden; }
.board-progress .bar { height: 100%; background: var(--accent); transition: width 1s linear; }
@media (prefers-reduced-motion: reduce) { .board-progress .bar { transition: none; } }
.pinned-note { margin: 4px 0 0; font-size: calc(13px * var(--content-scale, 1)); color: var(--text-muted); }
.board-empty { margin: 40px 0; text-align: center; color: var(--text-muted); font-size: calc(18px * var(--content-scale, 1)); }
.muted { color: var(--text-muted); }
.bad { color: var(--danger); font-weight: 700; }
.stale { color: var(--text-muted) !important; }

/* 전체 */
.all-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(calc(260px * var(--content-scale, 1)), 100%), 1fr)); gap: 12px; margin-top: 14px; }
.all-card {
  text-align: left; padding: 16px; border-radius: 16px; background: var(--bg-card); border: 2px solid var(--border-card);
  display: flex; flex-direction: column; gap: 8px; cursor: pointer; font: inherit; color: var(--text-primary);
}
.all-card.issue { border-color: var(--danger); }
.all-head { display: flex; align-items: center; gap: 8px; }
.all-name { flex: 1; min-width: 0; font-size: calc(20px * var(--content-scale, 1)); font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.all-issue { font-size: calc(13px * var(--content-scale, 1)); font-weight: 700; color: var(--danger); white-space: nowrap; }
.all-env { display: flex; flex-wrap: wrap; gap: 2px 18px; font-size: calc(32px * var(--content-scale, 1)); font-weight: 800; font-variant-numeric: tabular-nums; }
.all-none { margin: 6px 0; font-size: calc(15px * var(--content-scale, 1)); color: var(--text-muted); }
.all-meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: calc(14px * var(--content-scale, 1)); }

/* 구역 하나 */
.zone-view { margin-top: 14px; display: flex; flex-direction: column; gap: 14px; }
.zone-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.zone-head h1 { margin: 0; font-size: calc(30px * var(--content-scale, 1)); }
.zone-age { font-size: calc(15px * var(--content-scale, 1)); color: var(--text-secondary); }
.env-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(calc(210px * var(--content-scale, 1)), 100%), 1fr)); gap: 12px; }
.env-big { min-width: 0; padding: 16px 20px; border-radius: 16px; background: var(--bg-card); border: 1px solid var(--border-card); display: flex; flex-direction: column; gap: 4px; }
.env-big b { font-size: calc(56px * var(--content-scale, 1)); line-height: 1.1; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.env-big.small b { font-size: calc(40px * var(--content-scale, 1)); }
.env-cap { font-size: calc(15px * var(--content-scale, 1)); font-weight: 700; color: var(--text-secondary); }
.tile-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(calc(220px * var(--content-scale, 1)), 100%), 1fr)); gap: 10px; }
.tile {
  text-align: left; padding: 14px 16px; border-radius: 14px; background: var(--bg-card); border: 2px solid var(--border-card);
  display: flex; flex-direction: column; gap: 4px; cursor: pointer; font: inherit; color: var(--text-primary); min-width: 0;
}
.tile.on { border-color: var(--accent); background: var(--accent-bg); }
.tile.off { border-color: var(--danger); }
.tile.off .tile-state { color: var(--danger); }
.tile-name { font-size: calc(15px * var(--content-scale, 1)); color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tile-state { font-size: calc(22px * var(--content-scale, 1)); overflow-wrap: anywhere; }
.info-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(calc(300px * var(--content-scale, 1)), 100%), 1fr)); gap: 12px; }
.info-box { padding: 14px 16px; border-radius: 14px; background: var(--bg-card); border: 1px solid var(--border-card); display: flex; flex-direction: column; gap: 8px; }
.info-box ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: calc(16px * var(--content-scale, 1)); }
.info-box li.done { color: var(--text-muted); }
.info-box li.error b { color: var(--danger); }
.info-box li.warning b { color: var(--warning-text, #92400e); }
.info-box p { margin: 0; font-size: calc(15px * var(--content-scale, 1)); }
.env-alert-line { font-size: calc(13px * var(--content-scale, 1)) !important; }
@media (max-width: 600px) {
  /* 휴대폰: 온도·습도는 나란히, 장치는 두 개씩 */
  .env-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .env-big { padding: 12px 14px; }
  .env-big b { font-size: calc(36px * var(--content-scale, 1)); }
  .env-big.small b { font-size: calc(28px * var(--content-scale, 1)); }
  .tile-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tile-state { font-size: calc(18px * var(--content-scale, 1)); }
  .zone-head h1 { font-size: calc(24px * var(--content-scale, 1)); }
}
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
</style>
