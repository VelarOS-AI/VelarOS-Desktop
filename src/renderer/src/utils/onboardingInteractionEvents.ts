/** 侧栏导航的引导事件。 */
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
