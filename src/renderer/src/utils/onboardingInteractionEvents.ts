/**
 * 新手引导通过侧栏页面选择事件继续。引导步骤在 `advance.eventName` 里声明事件，
 * `TourHost` 监听。输入框那边的引导事件在 `@velaros-ai/ui/conversation/composer`。
 */
export const OnboardingSidebarPageSelectedEventName = 'velaros:onboarding-sidebar-page-selected'

interface SidebarPageSelectedDetail {
  /** 页面注册表 id。 */
  page: string
}

export function dispatchOnboardingSidebarPageSelected(page: string): void {
  const normalizedPage = page.trim()
  if (!normalizedPage) return

  window.dispatchEvent(
    new CustomEvent<SidebarPageSelectedDetail>(OnboardingSidebarPageSelectedEventName, {
      // 页面来自注册表；这里不再维护一份页面闭集。
      detail: { page: normalizedPage },
    })
  )
}
