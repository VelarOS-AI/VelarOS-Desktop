export interface ToolActivityDisclosureLifecycleInput {
  currentExpanded: boolean
  currentContentRequested: boolean
  wasRunning: boolean
  userInteracted: boolean
  hasRunningTool: boolean
  hasFollowingContent: boolean
}

export interface ToolActivityDisclosureLifecycleState {
  expanded: boolean
  contentRequested: boolean
}

export function resolveToolActivityDisclosureLifecycle({
  currentExpanded,
  currentContentRequested,
  userInteracted,
  hasRunningTool,
}: ToolActivityDisclosureLifecycleInput): ToolActivityDisclosureLifecycleState {
  if (hasRunningTool) return {
      expanded: userInteracted ? currentExpanded : true,
      contentRequested: true,
    }

  return {
    expanded: currentExpanded,
    contentRequested: currentContentRequested,
  }
}
