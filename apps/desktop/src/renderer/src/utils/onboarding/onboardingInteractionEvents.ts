// composer ↔ 引导的 DOM 事件名契约收敛到 @velaros/conversation-ui/composer 单源（pass-5）。
import {
  dispatchOnboardingComposerAddMenuOpened,
  dispatchOnboardingComposerModelMenuOpened,
  OnboardingCloseComposerMenusEventName,
  OnboardingComposerAddMenuOpenedEventName,
  OnboardingComposerModelMenuOpenedEventName,
} from '@velaros/conversation-ui/composer'
import { toNullable } from '@velaros/core'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

export const OnboardingWorkspaceDemoSelectedEventName = 'velaros:onboarding-workspace-demo-selected'
export const OnboardingProjectBoundEventName = 'velaros:onboarding-project-bound'
export const OnboardingWorkbenchCodeGraphDecisionEventName =
  'velaros:onboarding-workbench-codegraph-decision'
export const OnboardingBrowserPageChoiceSelectedEventName =
  'velaros:onboarding-browser-page-choice-selected'
export const OnboardingBrowserStartPageSubmittedEventName =
  'velaros:onboarding-browser-start-page-submitted'
export const OnboardingShowBrowserSideChatEventName = 'velaros:onboarding-show-browser-side-chat'
export const OnboardingBrowserElementPickerFinishedEventName =
  'velaros:onboarding-browser-element-picker-finished'
export const OnboardingStopBrowserElementPickerEventName =
  'velaros:onboarding-stop-browser-element-picker'
// 再导出 composer 事件名/派发器，保持 onboarding tour 既有消费点不破。
export {
  dispatchOnboardingComposerAddMenuOpened,
  dispatchOnboardingComposerModelMenuOpened,
  OnboardingCloseComposerMenusEventName,
  OnboardingComposerAddMenuOpenedEventName,
  OnboardingComposerModelMenuOpenedEventName,
}
export const OnboardingCloseWorkspaceDockMenusEventName =
  'velaros:onboarding-close-workspace-dock-menus'
export const OnboardingCloseSidebarSessionSearchEventName =
  'velaros:onboarding-close-sidebar-session-search'
export const OnboardingSidebarDemoFolderCreatedEventName =
  'velaros:onboarding-sidebar-demo-folder-created'
export const OnboardingSidebarDemoFolderArchivedEventName =
  'velaros:onboarding-sidebar-demo-folder-archived'
export const OnboardingSidebarDemoFolderRestoredEventName =
  'velaros:onboarding-sidebar-demo-folder-restored'
export const OnboardingSidebarPageSelectedEventName = 'velaros:onboarding-sidebar-page-selected'

export type OnboardingSidebarPage = 'chat' | 'workbench' | 'tasks' | 'settings'

interface SidebarPageSelectedDetail {
  page: OnboardingSidebarPage
}

interface WorkspaceDemoSelectedDetail {
  space: WorkspaceSpaceKind
}

export type OnboardingProjectSource = 'existing' | 'new'

export interface OnboardingProjectSelection {
  projectRoot: string
  source: OnboardingProjectSource
}

export interface OnboardingBrowserPageChoice {
  address: string
  prompt: string
}

interface BrowserPageChoiceSelectedDetail {
  choice: OnboardingBrowserPageChoice
}

let selectedWorkspaceDemo: Nullable<WorkspaceSpaceKind> = null
let selectedProject: Nullable<OnboardingProjectSelection> = null
let selectedBrowserPageChoice: Nullable<OnboardingBrowserPageChoice> = null
let pendingBrowserStartPageDraft: Nullable<{ address: string }> = null
let sidebarDemoFolderId: Nullable<string> = null

export function resetOnboardingInteractionState(): void {
  selectedWorkspaceDemo = null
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
  if (page !== 'chat' && page !== 'workbench' && page !== 'tasks' && page !== 'settings') return

  window.dispatchEvent(
    new CustomEvent<SidebarPageSelectedDetail>(OnboardingSidebarPageSelectedEventName, {
      detail: { page },
    })
  )
}

export function dispatchOnboardingWorkspaceDemoSelected(space: WorkspaceSpaceKind): void {
  selectedWorkspaceDemo = space
  window.dispatchEvent(
    new CustomEvent<WorkspaceDemoSelectedDetail>(OnboardingWorkspaceDemoSelectedEventName, {
      detail: { space },
    })
  )
}

export function readOnboardingWorkspaceDemoSelection(): Nullable<WorkspaceSpaceKind> {
  return selectedWorkspaceDemo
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

export function readOnboardingProjectSelection(): Nullable<OnboardingProjectSelection> {
  return selectedProject
}

export function dispatchOnboardingWorkbenchCodeGraphDecision(decision: 'build' | 'skip'): void {
  window.dispatchEvent(
    new CustomEvent(OnboardingWorkbenchCodeGraphDecisionEventName, { detail: { decision } })
  )
}

export function dispatchOnboardingBrowserPageChoiceSelected(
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

export function readOnboardingBrowserPageChoice(): Nullable<OnboardingBrowserPageChoice> {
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

export function dispatchOnboardingShowBrowserSideChat(): void {
  window.dispatchEvent(new CustomEvent(OnboardingShowBrowserSideChatEventName))
}

export function dispatchOnboardingBrowserElementPickerFinished(): void {
  window.dispatchEvent(new CustomEvent(OnboardingBrowserElementPickerFinishedEventName))
}

export function dispatchOnboardingStopBrowserElementPicker(): void {
  window.dispatchEvent(new CustomEvent(OnboardingStopBrowserElementPickerEventName))
}

export function dispatchOnboardingCloseComposerMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseComposerMenusEventName))
}

export function dispatchOnboardingCloseWorkspaceDockMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseWorkspaceDockMenusEventName))
}

export function dispatchOnboardingCloseSidebarSessionSearch(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseSidebarSessionSearchEventName))
}
