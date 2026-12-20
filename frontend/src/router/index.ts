import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth.store'
import { useNotificationStore } from '../stores/notification.store'
import { resolveMode, type LayoutPref } from '../composables/useLayoutMode'

/**
 * 로그인/루트 진입 시 기본 페이지 — 태블릿 모드는 구역 관리(하우스 고정 기기 용도),
 * 그 외(모바일·데스크탑)는 우리 농장(대시보드).
 * 라우터는 composable 밖이므로 localStorage + innerWidth 로 직접 판정한다.
 */
export function defaultAuthedPath(): string {
  const pref = (typeof window !== 'undefined'
    ? (localStorage.getItem('sf-layout-mode') as LayoutPref | null)
    : null) ?? 'auto'
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280
  return resolveMode(pref, w) === 'tablet' ? '/groups' : '/dashboard'
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('../views/Login.vue'),
      meta: { title: '로그인', public: true }
    },
    {
      path: '/',
      redirect: () => defaultAuthedPath(),
    },
    {
      path: '/change-password',
      name: 'change-password',
      component: () => import('../views/ChangePassword.vue'),
      meta: { title: '비밀번호 변경', requiresAuth: true }
    },
    {
      path: '/dashboard',
      name: 'dashboard',
      component: () => import('../views/Dashboard.vue'),
      meta: { title: '우리 농장', requiresAuth: true }
    },
    {
      // 상황판 — 구역마다 한 화면씩 자동 넘김(보기 전용). 농장 관리자용
      path: '/board',
      name: 'board',
      component: () => import('../views/Board.vue'),
      meta: { title: '상황판', requiresAuth: true, denyFarmUser: true }
    },
    {
      path: '/sensors',
      name: 'sensors',
      component: () => import('../views/Sensors.vue'),
      meta: { title: '농장 환경', requiresAuth: true }
    },
    {
      path: '/automation',
      name: 'automation',
      component: () => import('../views/Automation.vue'),
      meta: { title: '자동화', requiresAuth: true, denyFarmUser: true }
    },
    {
      path: '/groups',
      name: 'groups',
      component: () => import('../views/Groups.vue'),
      meta: { title: '구역 관리', requiresAuth: true }
    },
    {
      path: '/users',
      name: 'users',
      component: () => import('../views/UserManagement.vue'),
      meta: { title: '사용자 관리', requiresAuth: true, requiresAdmin: true }
    },
    {
      path: '/reports',
      name: 'reports',
      component: () => import('../views/Reports.vue'),
      meta: { title: '기록 보기', requiresAuth: true }
    },
{
      path: '/alerts',
      name: 'alerts',
      component: () => import('../views/Alerts.vue'),
      meta: { title: '이상 알림', requiresAuth: true }
    },
    {
      path: '/activity-log',
      name: 'activity-log',
      component: () => import('../views/ActivityLog.vue'),
      meta: { title: '동작 이력', requiresAuth: true }
    },
    {
      path: '/work-log',
      name: 'work-log',
      component: () => import('../modules/work-log/WorkLogView.vue'),
      meta: { title: '농작업 일정', requiresAuth: true }
    },
    {
      path: '/config-deploy',
      name: 'config-deploy',
      component: () => import('../views/ConfigDeploy.vue'),
      meta: { title: '설정 배포', requiresAuth: true, requiresAdmin: true }
    },
    {
      path: '/emergency-failover',
      name: 'emergency-failover',
      component: () => import('../views/EmergencyFailover.vue'),
      meta: { title: '단독 운전 설정', requiresAuth: true, denyFarmUser: true }
    },
    {
      path: '/gateways',
      name: 'gateways',
      component: () => import('../views/GatewayManagement.vue'),
      meta: { title: '게이트웨이 관리', requiresAuth: true, requiresAdmin: true }
    },
    {
      path: '/crop-management',
      name: 'crop-management',
      component: () => import('../modules/crop-management/CropManagementView.vue'),
      meta: { title: '생육관리', requiresAuth: true }
    },
    {
      path: '/spray-schedule',
      name: 'spray-schedule',
      component: () => import('../modules/spray-schedule/SprayScheduleView.vue'),
      meta: { title: '방재일정', requiresAuth: true }
    },
    {
      path: '/worker-payroll',
      name: 'worker-payroll',
      component: () => import('../modules/worker-payroll/WorkerPayrollView.vue'),
      meta: { title: '일꾼 관리', requiresAuth: true }
    },
    {
      path: '/gateways/:id/env',
      name: 'gateway-env',
      component: () => import('../views/GatewayEnvSettings.vue'),
      meta: { title: '게이트웨이 환경 설정', requiresAuth: true, denyFarmUser: true }
    },
    {
      path: '/admin/farms',
      name: 'admin-farms',
      component: () => import('../views/AdminFarmManagement.vue'),
      meta: { title: '농장 관리', requiresAuth: true, requiresAdmin: true }
    },
  ]
})

// 인증 가드 - Pinia 스토어 기반
router.beforeEach(async (to, _from, next) => {
  const authStore = useAuthStore()

  // 공개 페이지는 그냥 통과
  if (to.meta.public) {
    next()
    return
  }

  // 인증이 필요한 페이지
  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    next('/login')
    return
  }

  // 임시 비밀번호 계정 → 비밀번호 변경 강제 (다른 모든 가드보다 우선)
  if (
    authStore.isAuthenticated &&
    authStore.user?.mustChangePassword &&
    to.path !== '/change-password'
  ) {
    next('/change-password')
    return
  }

  // 일꾼 계정(farm_user + 근무 프로필 연결)은 정산 페이지만 접근 가능
  if (authStore.isAuthenticated && authStore.isFarmUser) {
    const isWorker =
      authStore.isWorkerAccount === null
        ? await authStore.resolveWorkerStatus()
        : authStore.isWorkerAccount === true
    if (isWorker && to.path !== '/worker-payroll' && to.path !== '/change-password') {
      next('/worker-payroll')
      return
    }
  }

  // farm_user 접근 불가 페이지
  if (to.meta.denyFarmUser && authStore.isFarmUser) {
    const notificationStore = useNotificationStore()
    notificationStore.error('접근 거부', '해당 메뉴에 접근할 수 없습니다.')
    next('/dashboard')
    return
  }

  // 관리자 권한이 필요한 페이지
  if (to.meta.requiresAdmin && !authStore.isAdmin) {
    const notificationStore = useNotificationStore()
    notificationStore.error('접근 거부', '관리자 권한이 필요합니다.')
    next('/dashboard')
    return
  }

  next()
})

// ── 청크 로드 실패 자동 복구 ──
// 프론트 재배포로 예전 lazy 청크(해시)가 서버에서 사라지면, 이미 열려있던 오래된 index가
// 라우트 전환 시 없어진 청크를 fetch하려다 "Failed to fetch dynamically imported module"로
// 깨진다. 이때 의도한 경로로 전체 로드(최신 index+청크)해 자동 복구한다. (세션당 1회 — 무한루프 방지)
const CHUNK_RELOAD_KEY = 'chunk-reload-attempt'
router.onError((error, to) => {
  const msg = (error as any)?.message || ''
  const isChunkError =
    /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to fetch/i.test(msg)
  if (!isChunkError) return
  if (sessionStorage.getItem(CHUNK_RELOAD_KEY)) return // 이미 한 번 복구 시도 → 무한루프 방지
  sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
  window.location.assign(to?.fullPath || window.location.pathname)
})
router.afterEach(() => {
  // 정상 네비게이션 성공 → 재시도 가드 해제 (이후 실제 실패 시 다시 복구 가능)
  sessionStorage.removeItem(CHUNK_RELOAD_KEY)
})

export default router
