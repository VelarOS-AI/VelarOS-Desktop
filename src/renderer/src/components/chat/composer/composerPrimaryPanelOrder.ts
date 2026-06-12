/**
 * 聊天输入「+」菜单**主面板**槽位顺序（自上而下）。
 *
 * - {@link import('./ComposerAddMenu.tsx').ComposerAddMenu} 主列表
 *
 * 主面板只保留用户主动打开菜单时仍需要展开的入口；外置功能和活动芯片顺序由
 * {@link COMPOSER_FUNCTION_BAR_CHIP_ORDER} 管理。
 */
export const COMPOSER_PRIMARY_PANEL_SLOT_ORDER = [
  'quick-prompts',
  'attachments',
  'skills',
] as const

export type ComposerPrimaryPanelSlotId = (typeof COMPOSER_PRIMARY_PANEL_SLOT_ORDER)[number]

/** FunctionBar 活动芯片顺序；plan / goal 已提升为显式开关，不再以可移除芯片呈现。 */
export const COMPOSER_FUNCTION_BAR_CHIP_ORDER = [
  'experimental',
  'browser-elements',
  'plugins',
  'skills',
] as const

export type ComposerFunctionBarChipSlotId = (typeof COMPOSER_FUNCTION_BAR_CHIP_ORDER)[number]
