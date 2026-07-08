import type { WorkspaceGitSummariesRefreshCompletion } from './workspaceGitSummariesRefreshPolicy'

export type {
  WorkspaceGitSummariesRefreshCompletion,
  WorkspaceGitSummariesRefreshReason,
  WorkspaceGitSummariesRefreshRequest,
} from './workspaceGitSummariesRefreshPolicy'
export {
  normalizeGitSummariesRootPath,
  shouldSkipGitSummariesRefresh,
  WORKSPACE_GIT_FILES_CHANGED_DEBOUNCE_MS,
  WORKSPACE_GIT_MIN_REFRESH_INTERVAL_MS,
} from './workspaceGitSummariesRefreshPolicy'

export type WorkspaceGitLineStatsRefreshReason =
  | 'mount'
  | 'files-changed'
  | 'workspace-bound'
  | 'git-action'
  | 'manual'

export interface WorkspaceGitLineStatsRefreshRequest {
  reason?: WorkspaceGitLineStatsRefreshReason
  force?: boolean
}

export type WorkspaceGitLineStatsRefreshCompletion = WorkspaceGitSummariesRefreshCompletion

export {
  normalizeGitSummariesRootPath as normalizeGitLineStatsRootPath,
  shouldSkipGitSummariesRefresh as shouldSkipGitLineStatsRefresh,
  WORKSPACE_GIT_FILES_CHANGED_DEBOUNCE_MS as WORKSPACE_GIT_LINE_STATS_FILES_CHANGED_DEBOUNCE_MS,
  WORKSPACE_GIT_MIN_REFRESH_INTERVAL_MS as WORKSPACE_GIT_LINE_STATS_MIN_REFRESH_INTERVAL_MS,
} from './workspaceGitSummariesRefreshPolicy'
