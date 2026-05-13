/**
 * Cache-busting key for worktree git summary refresh in Dev Console.
 */

export interface WorktreeGitRefreshKeyInput {
  sessionId: string
  /** Session workspace token from chat session (numeric). */
  workspaceVersion: string | number
  latestUserMessageId: string
  /** Matches prior scroll-key behavior: numeric epoch or empty when absent. */
  lastRunFinishedAt: string | number
  runtimeStatus: string
  targetWorkspaceRoot: string
  targetWorkspaceMode: string
  targetBranchName: string
}

export function worktreeGitRefreshKey(input: WorktreeGitRefreshKeyInput): string {
  return [
    input.sessionId,
    String(input.workspaceVersion),
    input.latestUserMessageId,
    String(input.lastRunFinishedAt),
    input.runtimeStatus,
    input.targetWorkspaceRoot,
    input.targetWorkspaceMode,
    input.targetBranchName,
  ].join(':')
}
