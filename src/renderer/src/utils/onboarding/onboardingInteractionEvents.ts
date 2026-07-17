import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

export const OnboardingWorkspaceDemoSelectedEventName = 'velaros:onboarding-workspace-demo-selected'
export const OnboardingProjectBoundEventName = 'velaros:onboarding-project-bound'
export const OnboardingBrowserPageChoiceSelectedEventName =
  'velaros:onboarding-browser-page-choice-selected'
export const OnboardingShowBrowserSideChatEventName = 'velaros:onboarding-show-browser-side-chat'
export const OnboardingBrowserElementPickerFinishedEventName =
  'velaros:onboarding-browser-element-picker-finished'
export const OnboardingStopBrowserElementPickerEventName =
  'velaros:onboarding-stop-browser-element-picker'
export const OnboardingComposerAddMenuOpenedEventName =
  'velaros:onboarding-composer-add-menu-opened'
export const OnboardingComposerModelMenuOpenedEventName =
  'velaros:onboarding-composer-model-menu-opened'
export const OnboardingCloseComposerMenusEventName = 'velaros:onboarding-close-composer-menus'
export const OnboardingCloseWorkspaceDockMenusEventName =
  'velaros:onboarding-close-workspace-dock-menus'

interface WorkspaceDemoSelectedDetail {
  space: WorkspaceSpaceKind
}

interface ProjectBoundDetail {
  projectRoot: string
}

export interface OnboardingBrowserPageChoice {
  address: string
  prompt: string
}

interface BrowserPageChoiceSelectedDetail {
  choice: OnboardingBrowserPageChoice
}

let selectedWorkspaceDemo: Nullable<WorkspaceSpaceKind> = null
let selectedProjectRoot: Nullable<string> = null
let selectedBrowserPageChoice: Nullable<OnboardingBrowserPageChoice> = null
let pendingBrowserStartPageDraft: Nullable<{ address: string }> = null

export function resetOnboardingInteractionState(): void {
  selectedWorkspaceDemo = null
  selectedProjectRoot = null
  selectedBrowserPageChoice = null
  pendingBrowserStartPageDraft = null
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

export function dispatchOnboardingProjectBound(projectRoot: string): void {
  const normalizedRoot = projectRoot.trim()
  if (!normalizedRoot) return

  selectedProjectRoot = normalizedRoot
  window.dispatchEvent(
    new CustomEvent<ProjectBoundDetail>(OnboardingProjectBoundEventName, {
      detail: { projectRoot: normalizedRoot },
    })
  )
}

export function readOnboardingProjectRoot(): Nullable<string> {
  return selectedProjectRoot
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

export function dispatchOnboardingShowBrowserSideChat(): void {
  window.dispatchEvent(new CustomEvent(OnboardingShowBrowserSideChatEventName))
}

export function dispatchOnboardingBrowserElementPickerFinished(): void {
  window.dispatchEvent(new CustomEvent(OnboardingBrowserElementPickerFinishedEventName))
}

export function dispatchOnboardingStopBrowserElementPicker(): void {
  window.dispatchEvent(new CustomEvent(OnboardingStopBrowserElementPickerEventName))
}

export function dispatchOnboardingComposerAddMenuOpened(): void {
  window.dispatchEvent(new CustomEvent(OnboardingComposerAddMenuOpenedEventName))
}

export function dispatchOnboardingComposerModelMenuOpened(): void {
  window.dispatchEvent(new CustomEvent(OnboardingComposerModelMenuOpenedEventName))
}

export function dispatchOnboardingCloseComposerMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseComposerMenusEventName))
}

export function dispatchOnboardingCloseWorkspaceDockMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseWorkspaceDockMenusEventName))
}
