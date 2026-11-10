import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

/**
 * 新手引导靠这两个事件往下走：侧栏切了页面、占位页选了工作区。引导步骤在 `advance.eventName` 里点名它们，
 * `TourHost` 监听。输入框那边的引导事件在 `@velaros-ai/ui/conversation/composer`。
 */
export const OnboardingWorkspaceDemoSelectedEventName = 'velaros:onboarding-workspace-demo-selected'
export const OnboardingSidebarPageSelectedEventName = 'velaros:onboarding-sidebar-page-selected'

interface SidebarPageSelectedDetail {
  /** 页面注册表 id。 */
  page: string
}

interface WorkspaceDemoSelectedDetail {
  space: WorkspaceSpaceKind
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

export function dispatchOnboardingWorkspaceDemoSelected(space: WorkspaceSpaceKind): void {
  window.dispatchEvent(
    new CustomEvent<WorkspaceDemoSelectedDetail>(OnboardingWorkspaceDemoSelectedEventName, {
      detail: { space },
    })
  )
}
