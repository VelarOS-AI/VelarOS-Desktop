/** 历史消息里已消费用户动作卡的展示策略（仅代码内切换，无设置项）。 */
export type ConsumedUserActionCardDisplayMode = 'hide' | 'disable'

/**
 * 已消费卡片：`'hide'` 不渲染；`'disable'` 保留灰显且不可操作。
 * 开发/调试时改此常量即可，勿接入 RendererPreferences。
 */
export const consumedUserActionCardDisplayMode: ConsumedUserActionCardDisplayMode = 'hide'

export function shouldHideConsumedUserActionCard(consumed: boolean): boolean {
  return consumed && consumedUserActionCardDisplayMode === 'hide'
}

export function shouldForceDisableConsumedUserActionCard(consumed: boolean): boolean {
  return consumed && consumedUserActionCardDisplayMode === 'disable'
}
