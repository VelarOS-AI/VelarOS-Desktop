export type WorkspaceGitSummariesRefreshReason =
  | 'mount'
  | 'refresh-key'
  | 'session-workspace-changed'
  | 'files-changed'
  | 'command-result'
  | 'workspace-bound'
  | 'surface-open'
  | 'git-action'
  | 'agent-run-finished'
  | 'manual'

export interface WorkspaceGitSummariesRefreshRequest {
  reason?: WorkspaceGitSummariesRefreshReason
  force?: boolean
}

export interface WorkspaceGitSummariesRefreshCompletion {
  rootPath: Nullable<string>
  completedAt: number
}

/** 文件监听触发的 Git 摘要刷新防抖，避免短时间内重复跑 git 命令。 */
export const WORKSPACE_GIT_FILES_CHANGED_DEBOUNCE_MS = 1800

/** 同一 root 在间隔内已完成刷新时跳过重复 IPC / git 命令。 */
export const WORKSPACE_GIT_MIN_REFRESH_INTERVAL_MS = 2000

export function normalizeGitSummariesRootPath(path: LooseOptional<string>): Nullable<string> {
  const normalized = path?.trim().replace(/\\/g, '/').replace(/\/+$/, '') ?? ''
  return normalized ? normalized : null
}

export function shouldSkipGitSummariesRefresh(
  lastCompleted: LooseOptional<WorkspaceGitSummariesRefreshCompletion>,
  rootPath: Nullable<string>,
  force: boolean,
  now = Date.now(),
): boolean {
  if (force || !lastCompleted) return false

  const elapsed = now - lastCompleted.completedAt
  if (elapsed >= WORKSPACE_GIT_MIN_REFRESH_INTERVAL_MS) return false

  return normalizeGitSummariesRootPath(lastCompleted.rootPath) === normalizeGitSummariesRootPath(rootPath)
}
