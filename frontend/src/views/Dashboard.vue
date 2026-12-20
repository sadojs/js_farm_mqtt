<template>
  <div class="page-container">
    <header class="page-header">
      <div>
        <h2>우리 농장</h2>
        <p class="page-description">농장의 현재 상태를 한눈에 확인하세요</p>
      </div>
      <div class="header-actions">
        <button
          @click="isEditMode ? exitEditMode() : enterEditMode()"
          class="btn-icon-action"
          :class="{ active: isEditMode }"
          :title="isEditMode ? '완료' : '편집'"
        >
          <span class="ico">{{ isEditMode ? '✓' : '⚙' }}</span>
          <span class="btn-label">{{ isEditMode ? '완료' : '편집' }}</span>
        </button>
        <button
          @click="refreshWeather"
          class="btn-icon-action"
          :disabled="loading"
          title="새로고침"
        >
          <span class="ico" :class="{ spin: loading }">↻</span>
          <span class="btn-label">{{ loading ? '조회 중...' : '새로고침' }}</span>
        </button>
      </div>
    </header>

    <div v-if="errorMessage" class="error-banner">
      {{ errorMessage }}
    </div>

    <AttentionStrip v-if="!isEditMode" />

    <!-- 대시보드 편집 모드 -->
    <div v-if="isEditMode" class="dashboard-edit-panel">
      <h4>위젯 설정</h4>
      <div class="widget-edit-list">
        <div v-for="widget in layout" :key="widget.id" class="widget-edit-item">
          <label class="widget-checkbox">
            <input type="checkbox" :checked="widget.visible" @change="toggleWidget(widget.id)" />
            <span>{{ widget.title }}</span>
          </label>
          <div class="widget-order-btns">
            <button @click="moveWidget(widget.id, 'up')" class="btn-order" aria-label="위로">↑</button>
            <button @click="moveWidget(widget.id, 'down')" class="btn-order" aria-label="아래로">↓</button>
          </div>
        </div>
      </div>
      <button @click="confirmResetLayout" class="btn-reset">기본값으로 초기화</button>
    </div>

    <!-- Hero row: 날씨 + 요약 카드 side-by-side (둘 다 visible일 때) -->
    <div v-if="weatherVisible || summaryVisible" class="hero-row">
      <!-- 날씨 위젯 -->
      <div v-if="weatherVisible" class="weather-card hero-weather">
        <div class="weather-top">
          <div class="weather-left">
            <div class="weather-icon-big">{{ weatherIcon }}</div>
            <div>
              <h3 class="weather-title">날씨 정보</h3>
              <span class="weather-location">{{ locationLabel }}</span>
            </div>
          </div>
          <div class="weather-right">
            <div class="weather-temp-line">
              <span class="weather-temp-big">{{ formatValue(weather.temperature, '') }}</span>
              <span class="weather-temp-unit">°C</span>
            </div>
            <div class="weather-condition">{{ weather.condition === 'rain' ? '비' : '맑음' }}</div>
          </div>
        </div>
        <div class="weather-details-grid">
          <div class="weather-detail-item">
            <span class="detail-label">💧 습도</span>
            <span class="detail-value">{{ formatValue(weather.humidity, '%') }}</span>
          </div>
          <div class="weather-detail-item">
            <span class="detail-label">💨 풍속</span>
            <span class="detail-value">{{ formatValue(weather.windSpeed, 'm/s') }}</span>
          </div>
          <div class="weather-detail-item">
            <span class="detail-label">🌧️ 강수량</span>
            <span class="detail-value">{{ formatValue(weather.precipitation, 'mm') }}</span>
          </div>
        </div>
      </div>

      <!-- 요약 카드 (활성 구역 + 자동 제어) — 날씨 오른쪽에 stacked -->
      <div v-if="summaryVisible" class="hero-summary">
        <SummaryCards />
      </div>
    </div>

    <!-- 넓은 화면(1200px 이상): 구역 목록 | 선택한 구역 현황 — 휴대폰·태블릿은 지금 그대로 -->
    <ZoneOverviewSplit v-if="isWide && !isEditMode" />

    <!-- 나머지 위젯 동적 렌더링 (weather + summary 제외) -->
    <template v-for="widget in nonHeroVisibleWidgets" :key="widget.id">
      <!-- 장치 상태 정보 위젯 -->
      <DeviceStatusCards v-if="widget.type === 'device-status'" />

      <!-- 관수 실행 이력 위젯 -->
      <IrrigationHistoryWidget v-else-if="widget.type === 'irrigation-history'" />

      <!-- 생육 현황 위젯 -->
      <GddDashboardWidget v-else-if="widget.type === 'gdd' && cropFeature.enabled" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { dashboardApi } from '../api/dashboard.api'
import SummaryCards from '../components/dashboard/SummaryCards.vue'
import AttentionStrip from '../components/dashboard/AttentionStrip.vue'
import ZoneOverviewSplit from '../components/dashboard/ZoneOverviewSplit.vue'
import DeviceStatusCards from '../components/dashboard/DeviceStatusCards.vue'
import IrrigationHistoryWidget from '../components/dashboard/IrrigationHistoryWidget.vue'
import GddDashboardWidget from '../modules/crop-management/GddDashboardWidget.vue'
import { useDashboardLayout } from '../composables/useDashboardLayout'
import { useCropFeature } from '../modules/crop-management/composables/useCropFeature'
import { useConfirm } from '../composables/useConfirm'
const { confirm: confirmDialog } = useConfirm()
async function confirmResetLayout() {
  const ok = await confirmDialog({ title: '화면 구성 초기화', message: '위젯 배치와 표시 설정을 기본값으로 되돌릴까요?', confirmText: '초기화', variant: 'warning' })
  if (ok) resetLayout()
}

const { feature: cropFeature } = useCropFeature()

const { isEditMode, layout, visibleWidgets, toggleWidget, moveWidget, enterEditMode, exitEditMode, resetLayout } = useDashboardLayout()

// Hero row: 날씨 + 요약 카드 (활성 구역, 자동 제어) — 첨부 디자인대로 side-by-side 레이아웃
const weatherVisible = computed(() => visibleWidgets.value.some(w => w.id === 'weather'))
const summaryVisible = computed(() => visibleWidgets.value.some(w => w.id === 'summary'))
const nonHeroVisibleWidgets = computed(() =>
  visibleWidgets.value.filter(w => w.id !== 'weather' && w.id !== 'summary')
)

const loading = ref(false)
const errorMessage = ref('')

// 넓은 화면 여부 (구역 현황 분할 위젯)
const wideQuery = typeof window !== 'undefined' ? window.matchMedia('(min-width: 1200px)') : null
const isWide = ref(!!wideQuery?.matches)
const onWideChange = (e: MediaQueryListEvent) => { isWide.value = e.matches }
onMounted(() => wideQuery?.addEventListener('change', onWideChange))
onBeforeUnmount(() => wideQuery?.removeEventListener('change', onWideChange))

const locationLabel = ref('-')
const weather = ref({
  temperature: null as number | null,
  humidity: null as number | null,
  precipitation: null as number | null,
  windSpeed: null as number | null,
  condition: 'clear',
})
const weatherIcon = computed(() => {
  if (weather.value.condition === 'rain') return '🌧️'
  return '☀️'
})

function formatValue(value: number | null, unit: string) {
  if (value === null || Number.isNaN(value)) return '-'
  return `${value}${unit}`
}

async function refreshWeather() {
  loading.value = true
  errorMessage.value = ''

  try {
    const weatherRes = await dashboardApi.getWeather()
    const data = weatherRes.data
    locationLabel.value = [data.location.level1, data.location.level2, data.location.level3]
      .filter(Boolean)
      .join(' ')
    weather.value = data.weather
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || '날씨 정보를 불러오지 못했습니다.'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  refreshWeather()
})
</script>

<style scoped>
.page-container {
  padding: 24px;
  max-width: 1200px;
  margin: 0 auto;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 24px;
  flex-wrap: nowrap;          /* 제목·액션 항상 한 줄 (이전: wrap → 좁으면 다음 줄로 밀림) */
  gap: 12px;
}
/* 제목 블록이 남는 폭을 차지하고 필요 시 줄어들도록 (액션 버튼은 고정) */
.page-header > div:first-child { flex: 1; min-width: 0; }

.page-header h2 {
  font-size: calc(28px * var(--content-scale, 1));
  font-weight: 700;
  color: var(--text-primary);
}

.page-description {
  color: var(--text-secondary);
  font-size: calc(14px * var(--content-scale, 1));
  margin-top: 4px;
}

.header-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-shrink: 0;
}

.btn-icon-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  background: transparent;
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  font-size: calc(13px * var(--content-scale, 1));
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.2s, background 0.2s, color 0.2s;
}
.btn-icon-action:hover:not(:disabled) { background: var(--accent-bg); color: var(--accent); border-color: var(--accent); }
.btn-icon-action:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-icon-action.active { background: var(--accent-bg); color: var(--accent); border-color: var(--accent); }
.btn-icon-action .ico { font-size: calc(15px * var(--content-scale, 1)); line-height: 1; display: inline-block; }
.btn-icon-action .ico.spin { animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.error-banner {
  margin-bottom: 16px;
  background: var(--danger-bg);
  color: var(--danger);
  border: 1px solid var(--danger);
  border-radius: 12px;
  padding: 14px 18px;
  font-size: calc(15px * var(--content-scale, 1));
}

/* 편집 패널 */
.dashboard-edit-panel {
  background: var(--bg-card);
  border: 2px dashed var(--accent);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 20px;
}
.dashboard-edit-panel h4 {
  font-size: calc(15px * var(--content-scale, 1));
  font-weight: 600;
  margin-bottom: 12px;
  color: var(--text-primary);
}
.widget-edit-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.widget-edit-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-primary);
}
.widget-checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: calc(14px * var(--content-scale, 1));
  cursor: pointer;
  color: var(--text-primary);
}
.widget-checkbox input {
  width: 18px;
  height: 18px;
  accent-color: var(--accent);
}
.widget-order-btns {
  display: flex;
  gap: 4px;
}
.btn-order {
  width: 28px;
  height: 28px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  font-size: calc(14px * var(--content-scale, 1));
  display: flex;
  align-items: center;
  justify-content: center;
}
.btn-order:hover { background: var(--accent-bg); }
.btn-reset {
  margin-top: 12px;
  padding: 6px 14px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: transparent;
  font-size: calc(13px * var(--content-scale, 1));
  cursor: pointer;
  color: var(--text-secondary);
}
.btn-reset:hover { background: var(--bg-hover); }

/* Hero row: 날씨(좌, 2/3) + 요약(우, 1/3) */
.hero-row {
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 16px;
  margin-bottom: 20px;
  align-items: stretch;
}
.hero-weather { margin-bottom: 0 !important; height: 100%; }
.hero-summary { display: flex; }
.hero-summary > * { width: 100%; }

/* 날씨 카드 */
.weather-card {
  background: linear-gradient(135deg, #5B9BE6 0%, #4A7FD4 50%, #3B6BC2 100%);
  border-radius: 16px;
  padding: 16px 20px;
  color: white;
  margin-bottom: 20px;
  box-shadow: 0 4px 16px rgba(74, 144, 217, 0.25);
  display: flex;
  flex-direction: column;
}

.weather-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}

.weather-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.weather-icon-big { font-size: calc(28px * var(--content-scale, 1)); }

.weather-title {
  font-size: calc(15px * var(--content-scale, 1));
  font-weight: 700;
  margin-bottom: 2px;
}

.weather-location {
  font-size: calc(13px * var(--content-scale, 1));
  opacity: 0.85;
}

.weather-right { text-align: right; }

.weather-temp-line {
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 2px;
}

.weather-temp-big {
  font-size: calc(36px * var(--content-scale, 1));
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.weather-temp-unit {
  font-size: calc(16px * var(--content-scale, 1));
  font-weight: 500;
  opacity: 0.85;
  margin-top: 2px;
}

.weather-condition {
  font-size: calc(14px * var(--content-scale, 1));
  opacity: 0.85;
  text-align: right;
  margin-top: 2px;
}

.weather-details-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.weather-detail-item {
  background: rgba(255, 255, 255, 0.18);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.detail-label {
  font-size: calc(13px * var(--content-scale, 1));
  opacity: 0.85;
  font-weight: 500;
}

.detail-value {
  font-size: calc(18px * var(--content-scale, 1));
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 768px) {
  .page-container { padding: 4px 0; }
  /* 모바일: 제목 + 편집/새로고침 버튼을 한 줄로 (세로 길이 절약) */
  .page-header {
    margin-bottom: 12px;
    flex-wrap: nowrap;
    align-items: center;
  }
  .page-header > div { min-width: 0; }
  .page-header .page-description { display: none; }  /* 한 줄 확보 위해 설명 숨김 */
  .page-header h2 {
    font-size: calc(22px * var(--content-scale, 1));
    white-space: nowrap;
  }
  .header-actions { flex-shrink: 0; gap: 8px; }
  /* 모바일: 편집/새로고침을 아이콘만 있는 정사각 버튼으로 (구역 관리 아이콘 버튼과 동일 44px) */
  .btn-icon-action { padding: 0; width: 44px; height: 44px; min-width: 44px; justify-content: center; }
  .btn-icon-action .btn-label { display: none; }
  .btn-icon-action .ico { font-size: calc(18px * var(--content-scale, 1)); }
  /* 모바일: 날씨 + 요약 세로 스택 */
  .hero-row {
    grid-template-columns: 1fr;
    gap: 12px;
    margin-bottom: 12px;
  }
  .weather-card { padding: 12px 14px; margin-bottom: 0; border-radius: 12px; }
  .weather-top { margin-bottom: 8px; }
  .weather-details-grid { gap: 6px; }
  .weather-detail-item { padding: 8px 10px; gap: 2px; }
  .weather-temp-big { font-size: calc(32px * var(--content-scale, 1)); }
  .detail-value { font-size: calc(16px * var(--content-scale, 1)); }
}

/* 태블릿 — 너무 좁아지면 hero도 stack */
@media (max-width: 900px) and (min-width: 769px) {
  .hero-row { grid-template-columns: 1fr; }
}
</style>
