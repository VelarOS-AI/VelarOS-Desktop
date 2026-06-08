/**
 * 聊天输入「+」菜单**主面板**槽位顺序（自上而下）。
 *
 * - {@link import('./ComposerAddMenu.tsx').ComposerAddMenu} 主列表
 * - {@link import('./ComposerActiveChipsBar.tsx').ComposerActiveChipsBar} 活动芯片行（跳过无芯片的槽位）
 *
 * **调整主面板 / 芯片相对顺序时只改本数组**，避免两处漂移。
 *
 * 「插件」子菜单**内部**条目顺序仍由 {@link import('./chatInputUtils.tsx').ChatPromptFeatureOptions}
 * 与 {@link import('@velaros/core/constants/promptFeatures.ts').PromptFeatureOrder} 决定（`activePluginOptions` 排序等同理）。
 *
 * 「实验功能」子菜单内编排 / 工作区沙箱开关顺序由
 * {@link import('./addMenu/ComposerAddMenuSubmenuSections.tsx').ComposerAddMenuSubmenuSections} 决定。
 */
export const COMPOSER_PRIMARY_PANEL_SLOT_ORDER = [
  'quick-prompts',
  'attachments',
  'run-profile',
  'goal-mode',
  'plan',
  'experimental',
  'auto-memory',
  'web-search',
  'permissions',
  'browser-elements',
  'plugins',
  'skills',
  'tests',
] as const

export type ComposerPrimaryPanelSlotId = (typeof COMPOSER_PRIMARY_PANEL_SLOT_ORDER)[number]

/** 主面板有入口但活动区不显示芯片的槽位（例如附件、开发区测例）。 */
export const COMPOSER_PRIMARY_PANEL_SLOTS_WITHOUT_ACTIVE_CHIPS = new Set<
  ComposerPrimaryPanelSlotId
>(['quick-prompts', 'attachments', 'tests'])
