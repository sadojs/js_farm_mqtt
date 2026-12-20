<template>
  <div class="irrigation-history-card">
    <div class="widget-header">
      <h3>관주 현황</h3>
      <span v-if="stats.todayCount > 0" class="badge">오늘 {{ stats.todayCount }}회</span>
    </div>

    <div v-if="irrigationLogs.length > 0" class="recent-logs">
      <div v-for="log in shownLogs" :key="log.id" class="log-entry">
        <div class="log-main">
          <span class="log-status" :class="getLogStatusClass(log)">
            {{ getLogTypeLabel(log) }}
          </span>
          <span class="log-name">{{ log.ruleName || '관주' }}</span>
          <span class="log-time">{{ formatTime(log.executedAt) }}</span>
        </div>
        <div class="log-summary">
          <span v-if="log.conditionsMet?.groupName" class="summary-chip group">{{ log.conditionsMet.groupName }}</span>
          <span v-if="log.conditionsMet?.deviceName" class="summary-chip device">{{ log.conditionsMet.deviceName }}</span>
          <span v-if="getRange(log)" class="summary-chip">{{ getRange(log) }}</span>
          <span v-if="log.conditionsMet?.enabledZones != null" class="summary-chip">{{ log.conditionsMet.enabledZones }}/{{ log.conditionsMet.totalZones }}구역</span>
          <span v-if="log.actionsExecuted?.estimatedDurationMin" class="summary-chip">소요 {{ log.actionsExecuted.estimatedDurationMin }}분</span>
          <span v-if="log.conditionsMet?.irrigationMin" class="summary-chip">관주 {{ log.conditionsMet.irrigationMin }}분</span>
          <span v-if="log.conditionsMet?.fertilizerMin" class="summary-chip">액비 {{ log.conditionsMet.fertilizerMin }}분</span>
        </div>
      </div>
    </div>
    <button v-if="irrigationLogs.length > COLLAPSED" type="button" class="btn-more" @click="expanded = !expanded">
      {{ expanded ? '접기' : `더 보기 (${irrigationLogs.length - COLLAPSED}건)` }}
    </button>
    <div v-if="irrigationLogs.length === 0" class="empty-text">최근 관주 실행 이력이 없습니다</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { automationLogApi } from '../../api/automation-log.api'
import type { AutomationLogEntry, AutomationLogStats } from '../../api/automation-log.api'

const stats = ref<AutomationLogStats>({ todayCount: 0, successRate: 0, mostActiveRule: null })
const irrigationLogs = ref<AutomationLogEntry[]>([])
// 대시보드가 너무 길어지지 않게 최근 4건만 먼저 보여 준다
const COLLAPSED = 4
const expanded = ref(false)
const shownLogs = computed(() => (expanded.value ? irrigationLogs.value : irrigationLogs.value.slice(0, COLLAPSED)))

function getLogTypeLabel(log: AutomationLogEntry): string {
  const t = log.conditionsMet?.type
  if (t === 'irrigation_started') return '시작'
  if (t === 'irrigation_cancelled') return '취소'
  return log.success ? '완료' : '실패'
}

function getLogStatusClass(log: AutomationLogEntry): string {
  const t = log.conditionsMet?.type
  if (t === 'irrigation_started') return 'started'
  if (t === 'irrigation_cancelled') return 'cancelled'
  return log.success ? 'success' : 'fail'
}

function formatTime(dateStr: string): string {
  const d = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin < 1) return '방금'
  if (diffMin < 60) return `${diffMin}분 전`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}시간 전`
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function hhmm(dateStr?: string): string {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// 시작/종료 시각 chip 텍스트 — 종료 row는 "08:00 → 08:35", 시작 row는 "08:00 시작"
function getRange(log: AutomationLogEntry): string {
  const cm = log.conditionsMet || {}
  const startedAt = (cm as any).startedAt as string | undefined
  const endedAt = (cm as any).endedAt as string | undefined
  // 종료/취소 row: backend가 명시 timestamp 보냈으면 그것 사용, 아니면 executedAt 활용 fallback
  if (cm.type === 'irrigation' || cm.type === 'irrigation_cancelled') {
    const s = startedAt ? hhmm(startedAt) : (cm as any).startTime
    const e = endedAt ? hhmm(endedAt) : hhmm(log.executedAt)
    if (s && e) return `${s} → ${e}`
  }
  // 시작 row: 시작 시각만
  if (cm.type === 'irrigation_started') {
    return (cm as any).startTime ? `${(cm as any).startTime} 시작` : ''
  }
  return (cm as any).startTime ?? ''
}

onMounted(async () => {
  const [s, l] = await Promise.all([
    automationLogApi.getStats(),
    automationLogApi.getLogs({ limit: 10, type: 'irrigation' }),
  ])
  stats.value = s
  irrigationLogs.value = Array.isArray(l) ? l : (l.data ?? [])
})
</script>

<style scoped>
.btn-more {
  display: block; width: 100%; margin-top: 8px; min-height: 44px;
  border: 1px dashed var(--border-color); border-radius: 10px; background: none;
  color: var(--text-secondary); font: inherit; font-size: calc(14px * var(--content-scale, 1)); font-weight: 600; cursor: pointer;
}
.irrigation-history-card {
  background: var(--bg-card);
  border-radius: 16px;
  padding: 24px;
  box-shadow: var(--shadow-card);
}
.widget-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.widget-header h3 {
  font-size: calc(18px * var(--content-scale, 1));
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
}
.badge {
  background: var(--accent-bg);
  color: var(--accent);
  padding: 4px 10px;
  border-radius: 12px;
  font-size: calc(13px * var(--content-scale, 1));
  font-weight: 600;
}

.log-entry {
  padding: 10px 0;
  border-bottom: 1px solid var(--border-light);
}
.log-entry:last-child { border-bottom: none; }

.log-main {
  display: flex;
  align-items: center;
  gap: 8px;
}
.log-status {
  padding: 2px 8px;
  border-radius: 6px;
  font-size: calc(12.5px * var(--content-scale, 1));
  font-weight: 600;
  flex-shrink: 0;
}
.log-status.success { background: #e8f5e9; color: #2e7d32; }
.log-status.fail { background: #ffebee; color: #c62828; }
.log-status.started { background: #e3f2fd; color: #1565c0; }
.log-status.cancelled { background: #fff3e0; color: #e65100; }
.log-name {
  flex: 1;
  font-size: calc(14px * var(--content-scale, 1));
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.log-time {
  font-size: calc(13px * var(--content-scale, 1));
  color: var(--text-muted);
  flex-shrink: 0;
}

.log-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
  padding-left: 4px;
}
.summary-chip {
  font-size: calc(12.5px * var(--content-scale, 1));
  color: var(--text-secondary);
  background: var(--bg-badge);
  padding: 2px 8px;
  border-radius: 6px;
  white-space: nowrap;
}
.summary-chip.group {
  color: #5c6bc0;
  font-weight: 600;
}
.summary-chip.device {
  color: var(--accent);
  font-weight: 600;
}

.empty-text {
  text-align: center;
  color: var(--text-muted);
  font-size: calc(14px * var(--content-scale, 1));
  padding: 16px 0;
}

@media (max-width: 768px) {
  .irrigation-history-card {
    padding: 14px;
    border-radius: 12px;
  }
  .widget-header {
    margin-bottom: 10px;
  }
  .log-entry {
    padding: 8px 0;
  }
}
</style>
