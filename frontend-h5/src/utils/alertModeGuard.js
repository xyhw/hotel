// frontend-h5/src/utils/alertModeGuard.js
// 门店告警模式弹窗的决策守卫（纯函数，无框架依赖，可被 node:test 直接导入）。
//
// 背景 bug（2026-10-16 喜鹊倾城案例）：无 active 群绑定的门店点「仅私聊」被
// saveHotelAlertMode 的 `if (!row?.binding) return` 静默吞掉——无反馈、radio 不动，
// 用户感知「无法选择」。守卫原则：能存则存（save），不能存必须说清原因，
// 禁止静默；文案面向用户解释「为什么点不了」与「当前实际生效方式」。

/**
 * @param {object} opts
 * @param {'private'|'both'|null} opts.mode 用户点选的目标模式（null = 跟随全局）
 * @param {boolean} opts.hasBinding 该门店是否有 active 群绑定（alertMode 的挂载点）
 * @param {boolean} opts.canGroup 套餐权益（专业版）是否允许群推送
 * @param {boolean} opts.groupReady 群通道是否就绪（已配 Webhook/机器人）
 * @returns {{ type: 'save' } | { type: 'toast', message: string } | { type: 'upgrade' }}
 */
export function resolveAlertModeAction({ mode, hasBinding, canGroup, groupReady }) {
  if (mode === 'both') {
    // 群 + 私聊：先看权益，再看群通道
    if (!canGroup) return { type: 'upgrade' }
    if (!groupReady) return { type: 'toast', message: '请先为该门店配置群 Webhook，再启用「群 + 私聊」' }
    return { type: 'save' }
  }
  // 仅私聊 / 跟随全局：无群绑定时没有 alertMode 挂载点，但实际推送本来就是私聊兜底
  if (!hasBinding) {
    if (mode === 'private') {
      return { type: 'toast', message: '该门店未绑定群，告警仅发私聊（已是当前生效方式，绑定群后可保存独立设置）' }
    }
    return { type: 'toast', message: '该门店未绑定群，告警按全局默认方式推送' }
  }
  return { type: 'save' }
}
