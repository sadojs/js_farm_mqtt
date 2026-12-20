<template>
  <section class="attention" :class="{ calm: items.length === 0 }" aria-label="확인할 것">
    <template v-if="items.length">
      <span class="att-cap">확인할 것</span>
      <router-link v-for="it in items" :key="it.key" :to="it.to" class="att-item" :class="it.level">
        <span class="att-count">{{ it.count }}</span>
        <span class="att-label">{{ it.label }}</span>
        <span class="att-go" aria-hidden="true">›</span>
      </router-link>
    </template>
    <p v-else class="att-ok">✓ 지금 확인할 것이 없습니다 — 경보·끊긴 장치·멈춘 센서 없음</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useDeviceStore } from '../../stores/device.store'
import { useNotificationStore } from '../../stores/notification.store'
import { isStale } from '../../utils/dataAge'

/** 아침에 대시보드를 열면 맨 위에서 바로 보이는 "확인할 것" — 누르면 그 화면으로 간다 (UI 검토 2026-12 9번) */

const deviceStore = useDeviceStore()
const notificationStore = useNotificationStore()

const now = ref(Date.now())
const timer = setInterval(() => { now.value = Date.now() }, 60_000)
onUnmounted(() => clearInterval(timer))

const items = computed(() => {
  const out: { key: string; count: number; label: string; to: string; level: 'danger' | 'warning' }[] = []
  const alerts = notificationStore.centerItems.filter((n) => !n.read && (n.type === 'error' || n.type === 'warning')).length
  if (alerts) out.push({ key: 'alerts', count: alerts, label: '읽지 않은 경보', to: '/alerts?tab=alerts', level: 'danger' })
  const offline = deviceStore.actuatorDevices.filter((d) => d.enabled !== false && !d.online).length
  if (offline) out.push({ key: 'offline', count: offline, label: '연결 끊긴 장치', to: '/groups', level: 'danger' })
  const stale = deviceStore.sensorDevices.filter((d) => d.enabled !== false && isStale(d.lastSeen, now.value)).length
  if (stale) out.push({ key: 'stale', count: stale, label: '값이 멈춘 측정기', to: '/sensors', level: 'warning' })
  return out
})
</script>

<style scoped>
.attention {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  padding: 10px 14px; margin-bottom: 16px;
  border-radius: 12px; border: 1px solid var(--warning-border, #fde68a);
  background: var(--warning-bg, #fef3c7);
}
.attention.calm { background: var(--accent-bg); border-color: transparent; }
.att-cap { font-size: calc(13px * var(--content-scale, 1)); font-weight: 700; color: var(--warning-text, #92400e); margin-right: 4px; }
.att-item {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 40px; padding: 6px 12px; border-radius: 999px;
  background: var(--bg-card); text-decoration: none; color: var(--text-primary);
  border: 1px solid var(--border-light);
  font-size: calc(14px * var(--content-scale, 1)); font-weight: 600;
  white-space: nowrap;
}
.att-count { font-weight: 800; }
.att-item.danger .att-count { color: var(--danger); }
.att-item.warning .att-count { color: var(--warning-text, #92400e); }
.att-go { color: var(--text-muted); }
.att-ok { margin: 0; font-size: calc(14px * var(--content-scale, 1)); color: var(--accent); font-weight: 600; }
</style>
