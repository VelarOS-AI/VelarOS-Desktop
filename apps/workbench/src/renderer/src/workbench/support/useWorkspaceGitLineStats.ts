/**
 * 独立 Workbench 应用的 Git 行统计灰跑实现（对位 desktop `@hooks/workspace/useWorkspaceGitLineStats`）。
 * 与 `useWorkspaceGitSummaries` 同判：片4 git 服务落地前恒空快照。
 */
import type { SystemWorkspaceGitLineStatsSnapshot } from '@velaros/core/types'

export type WorkspaceGitLineStatsRefreshReason =
  | 'mount'
  | 'manual'
  | 'files-changed'
  | 'workspace-bound'
  | 'git-action'

export interface WorkspaceGitLineStatsRefreshRequest {
  reason?: WorkspaceGitLineStatsRefreshReason
  force?: boolean
}

export interface UseWorkspaceGitLineStatsOptions {
  enabled?: boolean
  refreshOnMount?: boolean
  watchFileChanges?: boolean
}

interface UseWorkspaceGitLineStatsResult {
  snapshot: Nullable<SystemWorkspaceGitLineStatsSnapshot>
  isLoading: boolean
  error: Nullable<string>
  refresh: (options?: WorkspaceGitLineStatsRefreshRequest) => Promise<void>
}

export function useWorkspaceGitLineStats(
  _sessionId: string,
  _options: UseWorkspaceGitLineStatsOptions = {}
): UseWorkspaceGitLineStatsResult {
  return {
    snapshot: null,
    isLoading: false,
    error: null,
    refresh: async () => {},
  }
}
