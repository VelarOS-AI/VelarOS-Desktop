import { useEffect, useMemo } from 'react'

import { useLatest } from '@hooks/generic'
import { useWorkspaceGitLineStats } from '@hooks/workspace/useWorkspaceGitLineStats'
import { useWorkspaceGitSummaries } from '@hooks/workspace/useWorkspaceGitSummaries'
import {
  buildWorkbenchGitChangeItems,
  buildWorkbenchGitDecorationMap,
  EMPTY_WORKBENCH_GIT_DECORATIONS,
} from '@/features/workbench/models/git/workbenchGitModel'
import {
  buildWorkbenchGitTopBarSummary,
  resolveWorkbenchCanShowGitBranchControl,
  resolveWorkbenchHasGitRepository,
} from '@/features/workbench/models/git/workbenchGitTopBarModel'
import {
  getWorkbenchSessionId,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'

interface UseWorkbenchGitStateOptions {
  activeProject: Nullable<WorkbenchProject>
  /** Git 相关 UI 可见时为 true（底部 Git 面板、Agent 变更预览等），触发完整快照拉取。 */
  gitSurfacesActive: boolean
}

/**
 * Workbench Git 状态：
 * - 顶栏 +/-：`useWorkspaceGitLineStats`（文件监听防抖，轻量 IPC）
 * - Git 面板 / 变更树：完整 `useWorkspaceGitSummaries`（按需拉取，不监听文件）
 */
export function useWorkbenchGitState({
  activeProject,
  gitSurfacesActive,
}: UseWorkbenchGitStateOptions) {
  const sessionId = activeProject ? getWorkbenchSessionId(activeProject.id) : 'workbench:none'
  const projectEnabled = !!activeProject

  const {
    activeSummary: summary,
    isLoading: isSummaryLoading,
    error: summaryError,
    refresh: refreshSummary,
  } = useWorkspaceGitSummaries(sessionId, {
    enabled: projectEnabled,
    refreshOnMount: false,
    watchFileChanges: false,
    watchSessionWorkspace: false,
  })

  const {
    snapshot: lineStatsSnapshot,
    isLoading: isLineStatsLoading,
    error: lineStatsError,
    refresh: refreshLineStats,
  } = useWorkspaceGitLineStats(sessionId, {
    enabled: projectEnabled,
    refreshOnMount: true,
    watchFileChanges: true,
  })

  const refreshSummaryLatest = useLatest(refreshSummary)

  const topBarSummary = useMemo(
    () => buildWorkbenchGitTopBarSummary(summary, lineStatsSnapshot),
    [lineStatsSnapshot, summary]
  )
  const canShowGitBranchControl = resolveWorkbenchCanShowGitBranchControl(
    summary,
    lineStatsSnapshot
  )
  const hasGitRepository = resolveWorkbenchHasGitRepository(summary, lineStatsSnapshot)
  const changeItems = useMemo(
    () => (summary?.repository ? buildWorkbenchGitChangeItems(summary.status?.entries ?? []) : []),
    [summary?.repository, summary?.status?.entries]
  )
  const decorations = useMemo(
    () =>
      summary?.repository
        ? buildWorkbenchGitDecorationMap(changeItems)
        : EMPTY_WORKBENCH_GIT_DECORATIONS,
    [changeItems, summary?.repository]
  )

  useEffect(() => {
    if (!activeProject || !gitSurfacesActive) return

    void refreshSummaryLatest.current({ reason: 'surface-open' })
  }, [activeProject?.id, gitSurfacesActive, refreshSummaryLatest])

  const refreshAfterGitAction = useMemo(
    () => async (): Promise<void> => {
      await Promise.all([
        refreshSummary({ reason: 'git-action', force: true }),
        refreshLineStats({ reason: 'git-action', force: true }),
      ])
    },
    [refreshLineStats, refreshSummary]
  )

  const refreshAfterAgentRun = useMemo(
    () => async (): Promise<void> => {
      await Promise.all([
        refreshSummary({ reason: 'agent-run-finished' }),
        refreshLineStats({ reason: 'files-changed' }),
      ])
    },
    [refreshLineStats, refreshSummary]
  )

  const refreshGitPanel = useMemo(
    () => async (): Promise<void> => {
      await Promise.all([
        refreshSummary({ reason: 'manual', force: true }),
        refreshLineStats({ reason: 'manual', force: true }),
      ])
    },
    [refreshLineStats, refreshSummary]
  )

  return {
    changeItems,
    canShowGitBranchControl,
    decorations,
    error: summaryError ?? lineStatsError,
    hasGitRepository,
    isLineStatsLoading,
    isLoading: isSummaryLoading,
    isSummaryLoading,
    lineStatsSnapshot,
    refresh: refreshGitPanel,
    refreshAfterAgentRun,
    refreshAfterGitAction,
    refreshGitPanel,
    refreshLineStats,
    refreshSummary,
    sessionId,
    summary,
    topBarSummary,
  }
}
