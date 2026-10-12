// B4 套餐门控（前端展示层统一入口）
// 数据源：/api/auth/me 的 entitlements（后端已做过期结算，过期付费档按 free 下发）。
// 前端只做提示/占位/锁定展示；真实拦截在各路由 403/429/423（后端兜底）。
// entitlements 拉取失败时各旗标 fail-open（避免误伤付费用户，free 误放行由后端门控拦住）。
import { computed, ref } from 'vue'
import { getProfile, type ProfileEntitlements } from '../services/profile'

const state = {
  loaded: false,
  loading: null as Promise<void> | null,
  entitlements: ref<ProfileEntitlements | null>(null),
  plan: ref('free'),
  planActive: ref(true),
}

async function loadOnce() {
  if (state.loaded) return
  if (!state.loading) {
    state.loading = (async () => {
      try {
        const profile = await getProfile().catch(() => null)
        state.entitlements.value = profile?.entitlements || null
        state.plan.value = String(profile?.plan || 'free')
        state.planActive.value = Boolean(profile?.planActive ?? true)
        state.loaded = true
      } finally {
        state.loading = null
      }
    })()
  }
  await state.loading
}

export const UPGRADE_HINT = '该功能为专业版权益，升级专业版可解锁'

export function usePlanGate() {
  const ent = computed<ProfileEntitlements>(() => state.entitlements.value || {})
  const isFree = computed(() => {
    const e = ent.value
    // entitlements 未拉到时不锁（fail-open）；拉到后按 code 判定（过期付费档后端已结算为 free）
    if (!state.entitlements.value) return false
    return String(e.code || state.plan.value || 'free') === 'free'
  })
  // 未拉到 entitlements 时全部 fail-open（真实拦截在后端 403/429），避免误伤付费用户
  const ready = computed(() => state.entitlements.value != null)
  return {
    load: loadOnce,
    ent,
    plan: state.plan,
    planActive: state.planActive,
    isFree,
    canUseBot: computed(() => !ready.value || Number(ent.value.wecomBotLimit ?? 0) > 0),
    canGroupNotify: computed(() => !ready.value || ent.value.wecomGroupNotifyEnabled === true),
    canAiDaily: computed(() => !ready.value || ent.value.aiDailyReportEnabled === true),
  }
}
