<template>
  <Teleport to="body">
    <TransitionGroup name="toast" tag="div" class="toast-container">
      <div
        v-for="n in notifications"
        :key="n.id"
        :class="['toast', `toast-${n.type}`]"
        role="alert"
      >
        <span class="toast-icon">{{ iconMap[n.type] }}</span>
        <div class="toast-body">
          <strong class="toast-title">{{ n.title }}</strong>
          <p v-if="n.message" class="toast-message">{{ n.message }}</p>
          <button v-if="n.ack" type="button" class="toast-ack" :disabled="acking === n.id" @click="acknowledge(n)">
            {{ acking === n.id ? '보내는 중…' : '확인했어요' }}
          </button>
        </div>
        <button class="toast-close" @click="remove(n.id)" aria-label="닫기">&times;</button>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useNotificationStore, type Notification } from '../../stores/notification.store'
import { envAlertsApi } from '../../api/env-config.api'

const store = useNotificationStore()
const { notifications } = storeToRefs(store)
const { remove } = store

// 경보 확인 — 서버가 다시 알림을 멈춘다
const acking = ref<string | null>(null)
async function acknowledge(n: Notification) {
  if (!n.ack) return
  acking.value = n.id
  try {
    if (n.ack.kind === 'env_alert') await envAlertsApi.ack(n.ack.groupId, n.ack.key)
    remove(n.id)
  } catch {
    store.add('error', '확인을 보내지 못했습니다', '잠시 후 다시 눌러 주세요.')
  } finally {
    acking.value = null
  }
}

const iconMap: Record<string, string> = {
  success: '\u2713',
  error: '\u2715',
  warning: '!',
  info: 'i',
}
</script>

<style scoped>
.toast-container {
  position: fixed;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  right: 16px;
  z-index: 9999;
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  max-width: 400px;
}

.toast {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-light, #e8e8e8);
  border-radius: 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  min-width: 280px;
}

.toast-success { border-left: 4px solid #4caf50; }
.toast-error   { border-left: 4px solid #e53935; }
.toast-warning { border-left: 4px solid #ff9800; }
.toast-info    { border-left: 4px solid #2196f3; }

.toast-icon {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(13px * var(--content-scale, 1));
  font-weight: 700;
  flex-shrink: 0;
  color: #fff;
}

.toast-success .toast-icon { background: #4caf50; }
.toast-error   .toast-icon { background: #e53935; }
.toast-warning .toast-icon { background: #ff9800; }
.toast-info    .toast-icon { background: #2196f3; }

.toast-body {
  flex: 1;
  min-width: 0;
}

.toast-title {
  display: block;
  font-size: calc(14px * var(--content-scale, 1));
  font-weight: 600;
  color: var(--text-primary, #333);
  line-height: 1.4;
}

.toast-message {
  margin-top: 2px;
  font-size: calc(13px * var(--content-scale, 1));
  color: var(--text-secondary, #555);
  line-height: 1.4;
}

.toast-ack {
  margin-top: 8px;
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 8px;
  border: none;
  background: var(--accent, #2e7d32);
  color: #fff;
  font-weight: 600;
  font-size: calc(13px * var(--content-scale, 1));
  cursor: pointer;
}
.toast-ack:disabled { opacity: 0.6; cursor: wait; }

.toast-close {
  background: none;
  border: none;
  font-size: calc(18px * var(--content-scale, 1));
  color: var(--text-muted, #999);
  cursor: pointer;
  padding: 0 2px;
  line-height: 1;
  flex-shrink: 0;
}

.toast-close:hover {
  color: var(--text-primary, #333);
}

/* Transition */
.toast-enter-active {
  transition: all 0.3s ease;
}
.toast-leave-active {
  transition: all 0.25s ease;
}
.toast-enter-from {
  opacity: 0;
  transform: translateY(20px);
}
.toast-leave-to {
  opacity: 0;
  transform: translateX(100%);
}

@media (max-width: 768px) {
  .toast-container {
    left: 16px;
    right: 16px;
    max-width: none;
    /* 하단 탭바(56px) 위에 띄운다 — 탭을 가리지 않게 */
    bottom: calc(56px + 16px + env(safe-area-inset-bottom, 0px));
  }
}
</style>
