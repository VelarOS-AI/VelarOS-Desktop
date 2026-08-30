// composer ↔ 引导的 DOM 事件名契约收敛到 @velaros-ai/ui/conversation/composer 单源（pass-5）。
import { toNullable } from '@velaros-ai/core'
import {
  OnboardingCloseComposerMenusEventName,
  OnboardingComposerAddMenuOpenedEventName,
  OnboardingComposerModelMenuOpenedEventName,
} from '@velaros-ai/ui/conversation/composer'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

export const OnboardingWorkspaceDemoSelectedEventName =
  'velaros:onboarding-workspace-demo-selected'
const OnboardingProjectBoundEventName = 'velaros:onboarding-project-bound'
export const OnboardingBrowserPageChoiceSelectedEventName =
  'velaros:onboarding-browser-page-choice-selected'
const OnboardingBrowserStartPageSubmittedEventName =
  'velaros:onboarding-browser-start-page-submitted'
export const OnboardingShowBrowserSideChatEventName = 'velaros:onboarding-show-browser-side-chat'
const OnboardingBrowserElementPickerFinishedEventName =
  'velaros:onboarding-browser-element-picker-finished'
export const OnboardingStopBrowserElementPickerEventName =
  'velaros:onboarding-stop-browser-element-picker'
// 再导出 composer 事件名/派发器，保持 onboarding tour 既有消费点不破。

export const OnboardingCloseWorkspaceDockMenusEventName =
  'velaros:onboarding-close-workspace-dock-menus'
export const OnboardingCloseSidebarSessionSearchEventName =
  'velaros:onboarding-close-sidebar-session-search'
const OnboardingSidebarDemoFolderCreatedEventName =
  'velaros:onboarding-sidebar-demo-folder-created'
const OnboardingSidebarDemoFolderArchivedEventName =
  'velaros:onboarding-sidebar-demo-folder-archived'
const OnboardingSidebarDemoFolderRestoredEventName =
  'velaros:onboarding-sidebar-demo-folder-restored'
export const OnboardingSidebarPageSelectedEventName =
  'velaros:onboarding-sidebar-page-selected'
export const OnboardingSidebarAccountMenuOpenedEventName =
  'velaros:onboarding-sidebar-account-menu-opened'

interface SidebarPageSelectedDetail {
  /** 页面注册表 id；Mod 页面同样通过这条事件进入按需教学。 */
  page: string
}

interface WorkspaceDemoSelectedDetail {
  space: WorkspaceSpaceKind
}

export type OnboardingProjectSource = 'existing' | 'new'

interface OnboardingProjectSelection {
  projectRoot: string
  source: OnboardingProjectSource
}

interface OnboardingBrowserPageChoice {
  address: string
  prompt: string
}

interface BrowserPageChoiceSelectedDetail {
  choice: OnboardingBrowserPageChoice
}

let selectedProject: Nullable<OnboardingProjectSelection> = null
let selectedBrowserPageChoice: Nullable<OnboardingBrowserPageChoice> = null
let pendingBrowserStartPageDraft: Nullable<{ address: string }> = null
let sidebarDemoFolderId: Nullable<string> = null

function resetOnboardingInteractionState(): void {
  selectedProject = null
  selectedBrowserPageChoice = null
  pendingBrowserStartPageDraft = null
  sidebarDemoFolderId = null
}

export function dispatchOnboardingSidebarDemoFolderCreated(folderId: string): void {
  const normalizedFolderId = folderId.trim()
  if (!normalizedFolderId) return

  sidebarDemoFolderId = normalizedFolderId
  window.dispatchEvent(
    new CustomEvent(OnboardingSidebarDemoFolderCreatedEventName, {
      detail: { folderId: normalizedFolderId },
    })
  )
}

export function readOnboardingSidebarDemoFolderId(): Nullable<string> {
  return sidebarDemoFolderId
}

export function dispatchOnboardingSidebarDemoFolderArchived(folderId: string): void {
  if (folderId.trim() !== sidebarDemoFolderId) return
  window.dispatchEvent(
    new CustomEvent(OnboardingSidebarDemoFolderArchivedEventName, { detail: { folderId } })
  )
}

export function dispatchOnboardingSidebarDemoFolderRestored(folderId: string): void {
  if (folderId.trim() !== sidebarDemoFolderId) return
  window.dispatchEvent(
    new CustomEvent(OnboardingSidebarDemoFolderRestoredEventName, { detail: { folderId } })
  )
}

export function dispatchOnboardingSidebarPageSelected(page: string): void {
  const normalizedPage = page.trim()
  if (!normalizedPage) return

  window.dispatchEvent(
    new CustomEvent<SidebarPageSelectedDetail>(OnboardingSidebarPageSelectedEventName, {
      // 页面来自注册表；这里不得再维护一份 Host 页面闭集，否则 Mod 页面永远发不出选择事件。
      detail: { page: normalizedPage },
    })
  )
}

export function dispatchOnboardingSidebarAccountMenuOpened(): void {
  window.dispatchEvent(new CustomEvent(OnboardingSidebarAccountMenuOpenedEventName))
}

export function dispatchOnboardingWorkspaceDemoSelected(space: WorkspaceSpaceKind): void {
  window.dispatchEvent(
    new CustomEvent<WorkspaceDemoSelectedDetail>(OnboardingWorkspaceDemoSelectedEventName, {
      detail: { space },
    })
  )
}

export function dispatchOnboardingProjectBound(
  projectRoot: string,
  source: OnboardingProjectSource
): void {
  const normalizedRoot = projectRoot.trim()
  if (!normalizedRoot) return

  selectedProject = { projectRoot: normalizedRoot, source }
  window.dispatchEvent(
    new CustomEvent<OnboardingProjectSelection>(OnboardingProjectBoundEventName, {
      detail: selectedProject,
    })
  )
}

function readOnboardingProjectSelection(): Nullable<OnboardingProjectSelection> {
  return selectedProject
}

function dispatchOnboardingBrowserPageChoiceSelected(
  choice: OnboardingBrowserPageChoice
): void {
  selectedBrowserPageChoice = choice
  pendingBrowserStartPageDraft = { address: choice.address }
  window.dispatchEvent(
    new CustomEvent<BrowserPageChoiceSelectedDetail>(OnboardingBrowserPageChoiceSelectedEventName, {
      detail: { choice },
    })
  )
}

function readOnboardingBrowserPageChoice(): Nullable<OnboardingBrowserPageChoice> {
  return selectedBrowserPageChoice
}

/** 空字符串代表“自定义网址”，因此用对象区分“待处理空值”和“没有请求”。 */
export function consumeOnboardingBrowserStartPageDraft(): Nullable<string> {
  const request = pendingBrowserStartPageDraft
  pendingBrowserStartPageDraft = null
  return toNullable(request?.address)
}

export function dispatchOnboardingBrowserStartPageSubmitted(): void {
  window.dispatchEvent(new CustomEvent(OnboardingBrowserStartPageSubmittedEventName))
}

function dispatchOnboardingShowBrowserSideChat(): void {
  window.dispatchEvent(new CustomEvent(OnboardingShowBrowserSideChatEventName))
}

export function dispatchOnboardingBrowserElementPickerFinished(): void {
  window.dispatchEvent(new CustomEvent(OnboardingBrowserElementPickerFinishedEventName))
}

function dispatchOnboardingStopBrowserElementPicker(): void {
  window.dispatchEvent(new CustomEvent(OnboardingStopBrowserElementPickerEventName))
}

function dispatchOnboardingCloseComposerMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseComposerMenusEventName))
}

function dispatchOnboardingCloseWorkspaceDockMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseWorkspaceDockMenusEventName))
}

function dispatchOnboardingCloseSidebarSessionSearch(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseSidebarSessionSearchEventName))
}
