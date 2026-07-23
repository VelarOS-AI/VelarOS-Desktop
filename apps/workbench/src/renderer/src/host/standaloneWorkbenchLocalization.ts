import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'

/**
 * 独立 Workbench 应用的本地化投影（占位实现）。
 *
 * Desktop 用 `createDesktopWorkbenchLocalization` 注入现有 i18n；独立应用在接上自己的语言包之前，用
 * 一个回显 key 的 translator 满足 `WorkbenchI18nContextValue` 契约，让依赖 `useWorkbenchI18n` 的产品
 * 组件可以装配。
 */
export const standaloneWorkbenchLocalization: WorkbenchI18nContextValue = {
  locale: 'en-US',
  setLocale: () => Promise.resolve(),
  t: (key) => key,
}
