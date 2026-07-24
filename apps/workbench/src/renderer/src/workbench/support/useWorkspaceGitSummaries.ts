/**
 * 独立 Workbench 应用的 Git 摘要灰跑实现（对位 desktop `@hooks/workspace/useWorkspaceGitSummaries`）。
 *
 * workspace git 动词（getWorkspaceGitDiff/Log/…）在独立宿主里尚未接线（W-IDE 片4 落 git 服务），
 * 本 hook 保持 desktop 返回面形状，恒返回空快照 + no-op refresh——`useWorkbenchGitState` 及其
 * 下游（git 装饰 / 顶栏摘要）自然降级为「无仓库」形态，不产生错误提示。
 */
import type { SystemWorkspaceGitSummary } from '@velaros/core/types'

export type WorkspaceGitSummariesRefreshReason =
  | 'mount'
  | 'manual'
  | 'refresh-key'
  | 'files-changed'
  | 'session-workspace'
  | 'surface-open'
  | 'workspace-bound'
  | 'git-action'
  | 'agent-run-finished'

export interface WorkspaceGitSummariesRefreshRequest {
  reason?: WorkspaceGitSummariesRefreshReason
  force?: boolean
}

export interface UseWorkspaceGitSummariesOptions {
  enabled?: boolean
  refreshKey?: number | string
  refreshOnMount?: boolean
  watchFileChanges?: boolean
  watchSessionWorkspace?: boolean
}

interface UseWorkspaceGitSummariesResult {
  summaries: readonly SystemWorkspaceGitSummary[]
  activeSummary: Nullable<SystemWorkspaceGitSummary>
  isLoading: boolean
  error: Nullable<string>
  refresh: (options?: WorkspaceGitSummariesRefreshRequest) => Promise<void>
}

export function useWorkspaceGitSummaries(
  _sessionId: string,
  _options: UseWorkspaceGitSummariesOptions = {}
): UseWorkspaceGitSummariesResult {
  return {
    summaries: [],
    activeSummary: null,
    isLoading: false,
    error: null,
    refresh: async () => {},
  }
}
