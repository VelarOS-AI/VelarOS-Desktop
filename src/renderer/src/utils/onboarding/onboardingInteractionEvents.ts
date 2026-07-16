import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

export const OnboardingWorkspaceDemoSelectedEventName = 'velaros:onboarding-workspace-demo-selected'
export const OnboardingProjectBoundEventName = 'velaros:onboarding-project-bound'
export const OnboardingBrowserNavigationSubmittedEventName =
  'velaros:onboarding-browser-navigation-submitted'
export const OnboardingCloseComposerMenusEventName = 'velaros:onboarding-close-composer-menus'
export const OnboardingCloseWorkspaceDockMenusEventName =
  'velaros:onboarding-close-workspace-dock-menus'

interface WorkspaceDemoSelectedDetail {
  space: WorkspaceSpaceKind
}

interface ProjectBoundDetail {
  projectRoot: string
}

let selectedWorkspaceDemo: Nullable<WorkspaceSpaceKind> = null
let selectedProjectRoot: Nullable<string> = null

export function resetOnboardingInteractionState(): void {
  selectedWorkspaceDemo = null
  selectedProjectRoot = null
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

export function dispatchOnboardingBrowserNavigationSubmitted(): void {
  window.dispatchEvent(new CustomEvent(OnboardingBrowserNavigationSubmittedEventName))
}

export function dispatchOnboardingCloseComposerMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseComposerMenusEventName))
}

export function dispatchOnboardingCloseWorkspaceDockMenus(): void {
  window.dispatchEvent(new CustomEvent(OnboardingCloseWorkspaceDockMenusEventName))
}
