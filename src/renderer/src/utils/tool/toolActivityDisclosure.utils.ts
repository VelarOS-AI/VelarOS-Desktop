export interface ToolActivityDisclosureLifecycleInput {
  currentExpanded: boolean
  currentContentRequested: boolean
  wasRunning: boolean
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
  wasRunning,
  hasRunningTool,
  hasFollowingContent,
}: ToolActivityDisclosureLifecycleInput): ToolActivityDisclosureLifecycleState {
  if (hasRunningTool) return {
      expanded: true,
      contentRequested: true,
    }

  if (wasRunning && hasFollowingContent) return {
      expanded: false,
      contentRequested: currentContentRequested,
    }

  return {
    expanded: currentExpanded,
    contentRequested: currentContentRequested,
  }
}
