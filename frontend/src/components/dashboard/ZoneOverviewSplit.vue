<template>
  <section v-if="zones.length" class="zo" aria-label="구역 현황">
    <nav class="zo-list" aria-label="구역">
      <span class="zo-cap">구역</span>
      <button
        v-for="z in zones" :key="z.id" type="button"
        class="zo-item" :class="{ sel: z.id === selectedId }"
        :aria-pressed="z.id === selectedId"
        @click="selectedId = z.id"
      >{{ z.name }}</button>
    </nav>

    <div v-if="zone" class="zo-detail">
      <div class="zo-head">
        <h3>{{ zone.name }} 현황</h3>
        <router-link to="/groups" class="zo-more">구역 관리 ›</router-link>
      </div>

      <div class="zo-big">
        <div v-for="k in ENV_KEYS" :key="k.key" class="zo-tile" :class="{ stale: env[k.key]?.value != null && isStale(env[k.key]?.updatedAt) }">
          <span class="zo-cap">{{ k.label }}</span>
          <b>{{ fmt(env[k.key]?.value, k.unit) }}</b>
          <span v-if="env[k.key]?.value != null" class="zo-hint">{{ isStale(env[k.key]?.updatedAt) ? '⚠ ' : '' }}{{ ageLabel(env[k.key]?.updatedAt) }}</span>
        </div>
        <div v-for="op in openers" :key="op.id" class="zo-tile clickable" role="button" tabindex="0"
          @click="openStatus(op.id, op.name)" @keydown.enter="openStatus(op.id, op.name)">
          <span class="zo-cap">{{ op.name }}</span>
          <b :class="{ 'zo-off': op.offline }">{{ op.state }}</b>
          <span class="zo-hint">눌러서 제어 현황</span>
        </div>
        <div v-for="d in others" :key="d.id" class="zo-tile clickable" role="button" tabindex="0"
          @click="openStatus(d.id, d.name)" @keydown.enter="openStatus(d.id, d.name)">
          <span class="zo-cap">{{ d.name }}</span>
          <b :class="{ 'zo-off': d.offline }">{{ d.state }}</b>
          <span class="zo-hint">눌러서 제어 현황</span>
        </div>
      </div>

      <div class="zo-row">
        <div class="zo-box">
          <span class="zo-cap">환경 경보</span>
          <p v-if="!alerts" class="zo-muted">불러오는 중…</p>
          <p v-else-if="!alerts.saved" class="zo-muted">꺼져 있음 — 구역 관리 → 구역 환경 설정에서 [환경 경보 켜기]</p>
          <p v-else-if="!alerts.items.some(i => i.enabled)" class="zo-muted">모든 항목 꺼짐</p>
          <div v-else class="zo-chips">
            <span v-for="i in alerts.items.filter(x => x.enabled)" :key="i.key" class="zo-chip">
              {{ i.label }} {{ i.threshold }}{{ i.unit }}{{ i.dir === 'low' ? '↓' : '↑' }} {{ i.minutes }}분
            </span>
          </div>
        </div>
        <div class="zo-box">
          <span class="zo-cap">최근 알림</span>
          <p v-if="recent.length === 0" class="zo-muted">이 구역의 최근 알림이 없습니다.</p>
          <ul v-else class="zo-ul">
            <li v-for="n in recent" :key="n.id" :class="n.type">
              <b>{{ n.title }}</b>
              <span class="zo-muted">{{ n.message }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <ControlStatusModal :device-id="statusId" :device-name="statusName" @close="statusId = null" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { useGroupStore } from '../../stores/group.store'
import { useDeviceStore } from '../../stores/device.store'
import { useNotificationStore } from '../../stores/notification.store'
import { useAutomationStore } from '../../stores/automation.store'
import { envConfigApi, envAlertsApi, type ResolvedValue, type EnvAlertSettings } from '../../api/env-config.api'
import ControlStatusModal from '../devices/ControlStatusModal.vue'
import { ageLabel, isStale } from '../../utils/dataAge'

const ENV_KEYS = [
  { key: 'internal_temp', label: '내부 온도', unit: '℃' },
  { key: 'internal_humidity', label: '내부 습도', unit: '%' },
] as const

/** 넓은 화면(1200px 이상) 대시보드 — 구역 목록 | 선택한 구역 현황 (검토 §7-10 ⑤) */

const groupStore = useGroupStore()
const deviceStore = useDeviceStore()
const notificationStore = useNotificationStore()
const automationStore = useAutomationStore()

const zones = computed(() => groupStore.iotGroups)
const selectedId = ref<string | null>(null)
const zone = computed(() => zones.value.find(z => z.id === selectedId.value) ?? null)
const env = ref<Record<string, ResolvedValue>>({})
const alerts = ref<EnvAlertSettings | null>(null)
const statusId = ref<string | null>(null)
const statusName = ref('')

watch(zones, (zs) => {
  if (!zs.some(z => z.id === selectedId.value)) selectedId.value = zs[0]?.id ?? null
}, { immediate: true })

watch(selectedId, async (id) => {
  env.value = {}
  alerts.value = null
  if (!id) return
  const [r, a] = await Promise.all([
    envConfigApi.getResolved(id).then(x => x.data).catch(() => ({})),
    envAlertsApi.get(id).then(x => x.data).catch(() => null),
  ])
  if (selectedId.value !== id) return
  env.value = r as Record<string, ResolvedValue>
  alerts.value = a
}, { immediate: true })

const live = (id: string) => deviceStore.devices.find(d => d.id === id)

const isOnline = (d: any) => (live(d.id) ?? d).online !== false

const openers = computed(() => {
  const devs = zone.value?.devices ?? []
  const seen = new Set<string>()
  const out: { id: string; name: string; state: string; offline: boolean }[] = []
  for (const d of devs) {
    if (d.equipmentType !== 'opener_open' || seen.has(d.id)) continue
    seen.add(d.id)
    const close = devs.find(x => x.id === d.pairedDeviceId)
    const offline = !isOnline(d) && (!close || !isOnline(close))
    const o = isOnline(d) && (live(d.id)?.switchState ?? d.switchState)
    const c = close ? isOnline(close) && (live(close.id)?.switchState ?? close.switchState) : false
    out.push({
      id: d.id,
      name: (d as any).openerGroupName || d.name,
      offline,
      state: offline ? '연결 끊김' : o ? '열림 동작 중' : c ? '닫힘 동작 중' : '멈춤',
    })
  }
  return out
})

// 관수 중 = 실제 관수가 진행 중이거나 구역 밸브(zone_*)가 열려 있을 때만.
// (원격제어·B접점 채널은 평소에도 켜져 있을 수 있어 "관수 중"의 근거가 아니다. 연결이 끊기면 상태를 알 수 없음)
function irrigationRunning(d: any): boolean {
  if (automationStore.getDeviceIrrigationStatus(d.id)?.isRunning) return true
  const l: any = live(d.id) ?? d
  const mapping = deviceStore.getEffectiveMapping(l) as Record<string, string>
  return Object.entries(mapping).some(([key, code]) => key.startsWith('zone_') && l.switchStates?.[code] === true)
}

const others = computed(() => (zone.value?.devices ?? [])
  .filter(d => d.equipmentType === 'fan' || d.equipmentType === 'irrigation')
  .map(d => {
    const l: any = live(d.id) ?? d
    if (!isOnline(d)) return { id: d.id, name: d.name, state: '연결 끊김', offline: true }
    if (d.equipmentType === 'irrigation') {
      return { id: d.id, name: d.name, state: irrigationRunning(d) ? '관수 중' : '관수 대기', offline: false }
    }
    return { id: d.id, name: d.name, state: l.switchState ? '가동 중' : '정지', offline: false }
  }))

const recent = computed(() => {
  const name = zone.value?.name
  if (!name) return []
  return notificationStore.centerItems
    .filter(n => n.title.includes(name) || n.message.includes(name))
    .slice(0, 3)
})

onMounted(() => {
  if (groupStore.groups.length === 0) groupStore.fetchGroups().catch(() => undefined)
})

function fmt(v: number | null | undefined, unit: string) {
  return v == null ? '-' : `${Math.round(Number(v) * 10) / 10}${unit}`
}
function openStatus(id: string, name: string) {
  statusName.value = name
  statusId.value = id
}
</script>

<style scoped>
.zo {
  display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 0;
  background: var(--bg-card); border: 1px solid var(--border-card); border-radius: 14px;
  box-shadow: var(--shadow-card); overflow: hidden; margin-bottom: 20px;
}
.zo-list { display: flex; flex-direction: column; gap: 6px; padding: 14px; border-right: 1px solid var(--border-light); }
.zo-cap { font-size: calc(12px * var(--content-scale, 1)); font-weight: 700; color: var(--text-muted); }
.zo-item {
  text-align: left; padding: 9px 12px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--border-light); background: var(--bg-card); color: var(--text-primary);
  font-size: calc(14px * var(--content-scale, 1));
}
.zo-item.sel { background: var(--accent-bg); border-color: var(--accent); font-weight: 700; }
.zo-detail { padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.zo-head { display: flex; align-items: baseline; gap: 10px; }
.zo-head h3 { margin: 0; flex: 1; font-size: calc(17px * var(--content-scale, 1)); color: var(--text-primary); }
.zo-more { font-size: calc(13px * var(--content-scale, 1)); color: var(--accent); text-decoration: none; font-weight: 600; }
.zo-big { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.zo-tile { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 10px; background: var(--bg-hover); min-width: 0; }
.zo-tile b { font-size: calc(17px * var(--content-scale, 1)); color: var(--text-primary); }
.zo-tile.clickable { cursor: pointer; border: 1px solid transparent; }
.zo-tile.clickable:hover, .zo-tile.clickable:focus-visible { border-color: var(--accent); outline: none; }
.zo-tile.stale b { color: var(--text-muted); }
.zo-tile.stale .zo-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.zo-chip {
  padding: 3px 9px; border-radius: 999px; background: var(--bg-card); border: 1px solid var(--border-light);
  font-size: calc(12px * var(--content-scale, 1)); color: var(--text-secondary); white-space: nowrap;
}
.zo-tile b.zo-off { color: var(--danger); }
.zo-hint { color: var(--warning-text, #92400e); font-weight: 600; }
.zo-hint { font-size: calc(12px * var(--content-scale, 1)); color: var(--text-muted); }
.zo-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.zo-box { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 10px; background: var(--bg-hover); min-width: 0; }
.zo-muted { margin: 0; color: var(--text-muted); font-size: calc(13px * var(--content-scale, 1)); line-height: 1.5; }
.zo-ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: calc(13px * var(--content-scale, 1)); color: var(--text-primary); }
.zo-ul li { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.zo-ul li.off { color: var(--text-muted); }
.zo-ul li.error b { color: var(--danger); }
.zo-ul li.warning b { color: var(--warning); }
</style>
