import { useEffect, useMemo, useState } from 'react'

import { Result } from '@shared/result'
import type { SystemWorkspaceGitLogResult } from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { WorkbenchChangesPanelGitProps } from '@/features/workbench/components/git/workbenchGitPanelProps'
import { useWorkbenchGitChangeActions } from '@/features/workbench/hooks/useWorkbenchGitChangeActions'
import { filterWorkbenchGitLogCommits } from '@/features/workbench/models/git/changesPanel.model'
import type {
  WorkbenchCommitDiffPreview,
  WorkbenchGitDiffPreview,
} from '@/features/workbench/models/git/changesPanel.types'
import {
  buildWorkbenchUnifiedDiffRows,
  buildWorkbenchUntrackedPreviewDiff,
} from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'
import { rendererIpc } from '@/ipc'

export function useWorkbenchChangesPanel(
  git: WorkbenchChangesPanelGitProps,
  onOpenFile: (path: string) => void
) {
  const {
    sessionId,
    projectRoot,
    summary,
    changeItems,
    hasUnsavedOpenTabs,
    selectedFilePath,
    onRefresh,
    onRepositoryChanged,
  } = git

  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()

  const [selectedChangePath, setSelectedChangePath] = useState<string | null>(null)
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null)
  const [diffPreview, setDiffPreview] = useState<WorkbenchGitDiffPreview | null>(null)
  const [isLoadingDiff, setIsLoadingDiff] = useState(false)
  const [diffError, setDiffError] = useState<string | null>(null)
  const [commitDiffPreview, setCommitDiffPreview] = useState<WorkbenchCommitDiffPreview | null>(
    null
  )
  const [isLoadingCommitDiff, setIsLoadingCommitDiff] = useState(false)
  const [commitDiffError, setCommitDiffError] = useState<string | null>(null)
  const [gitLog, setGitLog] = useState<SystemWorkspaceGitLogResult | null>(null)
  const [isLoadingLog, setIsLoadingLog] = useState(false)
  const [gitLogError, setGitLogError] = useState<string | null>(null)
  const [logSearch, setLogSearch] = useState('')
  const [selectedLogBranch, setSelectedLogBranch] = useState<string | null>(null)

  const status = summary?.status ?? null

  const {
    pendingFileAction,
    newBranchName,
    setNewBranchName,
    pendingBranchAction,
    isBranchBusy,
    runFileAction,
    switchBranch,
    createBranch,
  } = useWorkbenchGitChangeActions({
    sessionId,
    locale,
    hasUnsavedOpenTabs,
    status,
    onRefresh,
    onRepositoryChanged,
    setSelectedChangePath,
    translate: { t, messageLatest, tLatest },
  })

  const {
    abandonInFlightRequests: abandonWorkspaceGitLog,
    completeIfActive: completeWorkspaceGitLogIfActive,
    isActive: isWorkspaceGitLogGenerationActive,
    start: startWorkspaceGitLog,
  } = useMonotonicAsyncRequest()

  const {
    abandonInFlightRequests: abandonWorkbenchFileDiff,
    completeIfActive: completeWorkbenchFileDiffIfActive,
    isActive: isWorkbenchFileDiffGenerationActive,
    start: startWorkbenchFileDiff,
  } = useMonotonicAsyncRequest()

  const {
    abandonInFlightRequests: abandonWorkbenchCommitDiff,
    completeIfActive: completeWorkbenchCommitDiffIfActive,
    isActive: isWorkbenchCommitDiffGenerationActive,
    start: startWorkbenchCommitDiff,
  } = useMonotonicAsyncRequest()

  const branch = status?.branch ?? t('common.unknown')
  const branches = summary?.branches ?? []
  const branchNamesKey = branches.map((entry) => entry.name).join('\n')
  const logBranch = selectedLogBranch ?? status?.branch ?? branches[0]?.name ?? ''
  const branchBlockedReason = hasUnsavedOpenTabs
    ? t('workbench.gitUnsavedBlockedDescription')
    : status?.changedFiles
      ? t('workbench.gitBranchDirtyBlockedDescription')
      : null

  const branchOptions = useMemo(
    () =>
      (summary?.branches ?? []).map((entry) => ({
        value: entry.name,
        label: entry.name,
        description: entry.current
          ? t('workbench.gitBranchCurrent')
          : entry.upstream
            ? t('workbench.gitBranchRemote', { upstream: entry.upstream })
            : t('workbench.gitBranchLocal'),
      })),
    [summary?.branches, t]
  )

  const selectedItem = useMemo(
    () =>
      changeItems.find((item) => item.path === selectedChangePath) ??
      changeItems.find((item) => item.path === selectedFilePath) ??
      changeItems[0] ??
      null,
    [changeItems, selectedChangePath, selectedFilePath]
  )

  const diffRows = useMemo(
    () => buildWorkbenchUnifiedDiffRows(diffPreview?.diff ?? ''),
    [diffPreview?.diff]
  )

  const commitDiffRows = useMemo(
    () => buildWorkbenchUnifiedDiffRows(commitDiffPreview?.diff ?? ''),
    [commitDiffPreview?.diff]
  )

  const filteredCommits = useMemo(
    () => filterWorkbenchGitLogCommits(gitLog?.commits ?? [], logSearch),
    [gitLog?.commits, logSearch]
  )

  const selectedCommit = useMemo(
    () => filteredCommits.find((commit) => commit.sha === selectedCommitSha) ?? null,
    [filteredCommits, selectedCommitSha]
  )

  useEffect(() => {
    if (!branches.length) {
      setSelectedLogBranch(null)
      return
    }

    if (selectedLogBranch && branches.some((entry) => entry.name === selectedLogBranch)) {
      return
    }

    setSelectedLogBranch(status?.branch ?? branches[0]?.name ?? null)
  }, [branchNamesKey, branches, selectedLogBranch, status?.branch])

  useEffect(() => {
    if (!summary?.repository) {
      abandonWorkspaceGitLog()
      setGitLog(null)
      setGitLogError(null)
      setIsLoadingLog(false)
      return
    }

    const generation = startWorkspaceGitLog()

    async function loadLog(): Promise<void> {
      setIsLoadingLog(true)
      setGitLogError(null)

      try {
        const result = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitLog(sessionId, {
            branch: logBranch || undefined,
            limit: 80,
          })
        )

        if (!isWorkspaceGitLogGenerationActive(generation)) {
          return
        }

        setGitLog(result)
      } catch (error) {
        if (!isWorkspaceGitLogGenerationActive(generation)) {
          return
        }

        setGitLog(null)
        setGitLogError(error instanceof Error ? error.message : String(error))
      } finally {
        completeWorkspaceGitLogIfActive(generation, () => setIsLoadingLog(false))
      }
    }

    void loadLog()
    return () => {
      abandonWorkspaceGitLog()
    }
  }, [
    abandonWorkspaceGitLog,
    completeWorkspaceGitLogIfActive,
    isWorkspaceGitLogGenerationActive,
    logBranch,
    sessionId,
    startWorkspaceGitLog,
    summary?.checkedAt,
    summary?.repository,
  ])

  useEffect(() => {
    if (!filteredCommits.length) {
      setSelectedCommitSha(null)
      return
    }

    if (!selectedCommitSha || !filteredCommits.some((commit) => commit.sha === selectedCommitSha)) {
      setSelectedCommitSha(filteredCommits[0]?.sha ?? null)
    }
  }, [filteredCommits, selectedCommitSha])

  useEffect(() => {
    if (!selectedItem) {
      abandonWorkbenchFileDiff()
      setDiffPreview(null)
      setDiffError(null)
      setIsLoadingDiff(false)
      return
    }

    const generation = startWorkbenchFileDiff()

    async function loadDiff(): Promise<void> {
      setIsLoadingDiff(true)
      setDiffError(null)

      try {
        if (selectedItem.group === 'untracked') {
          const file = Result.unwrap(
            await rendererIpc.workbench.readWorkbenchFile({
              projectRoot,
              path: selectedItem.path,
              maxChars: 40_000,
            })
          )

          if (!isWorkbenchFileDiffGenerationActive(generation)) {
            return
          }

          setDiffPreview({
            path: selectedItem.path,
            scope: 'untracked',
            diff: buildWorkbenchUntrackedPreviewDiff(file.content),
            truncated: file.truncated,
          })
          return
        }

        const result = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitDiff(sessionId, {
            path: selectedItem.path,
            originalPath: selectedItem.originalPath,
            staged: selectedItem.group === 'staged',
            maxChars: 40_000,
          })
        )

        if (!isWorkbenchFileDiffGenerationActive(generation)) {
          return
        }

        setDiffPreview({
          path: selectedItem.path,
          scope: result.scope,
          diff: result.diff,
          truncated: result.truncated,
        })
      } catch (error) {
        if (!isWorkbenchFileDiffGenerationActive(generation)) {
          return
        }

        setDiffPreview(null)
        setDiffError(error instanceof Error ? error.message : String(error))
      } finally {
        completeWorkbenchFileDiffIfActive(generation, () => setIsLoadingDiff(false))
      }
    }

    void loadDiff()
    return () => {
      abandonWorkbenchFileDiff()
    }
  }, [
    abandonWorkbenchFileDiff,
    completeWorkbenchFileDiffIfActive,
    isWorkbenchFileDiffGenerationActive,
    projectRoot,
    selectedItem,
    sessionId,
    startWorkbenchFileDiff,
  ])

  useEffect(() => {
    if (!selectedCommit) {
      abandonWorkbenchCommitDiff()
      setCommitDiffPreview(null)
      setCommitDiffError(null)
      setIsLoadingCommitDiff(false)
      return
    }

    const generation = startWorkbenchCommitDiff()
    const commit = selectedCommit

    async function loadCommitDiff(): Promise<void> {
      setIsLoadingCommitDiff(true)
      setCommitDiffError(null)

      try {
        const result = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitDiff(sessionId, {
            commitSha: commit.sha,
            maxChars: 60_000,
          })
        )

        if (!isWorkbenchCommitDiffGenerationActive(generation)) {
          return
        }

        setCommitDiffPreview({
          commitSha: commit.sha,
          diff: result.diff,
          truncated: result.truncated,
        })
      } catch (error) {
        if (!isWorkbenchCommitDiffGenerationActive(generation)) {
          return
        }

        setCommitDiffPreview(null)
        setCommitDiffError(error instanceof Error ? error.message : String(error))
      } finally {
        completeWorkbenchCommitDiffIfActive(generation, () => setIsLoadingCommitDiff(false))
      }
    }

    void loadCommitDiff()
    return () => {
      abandonWorkbenchCommitDiff()
    }
  }, [
    abandonWorkbenchCommitDiff,
    completeWorkbenchCommitDiffIfActive,
    isWorkbenchCommitDiffGenerationActive,
    selectedCommit,
    sessionId,
    startWorkbenchCommitDiff,
  ])

  function openChange(item: WorkbenchGitChangeItem): void {
    setSelectedChangePath(item.path)
    onOpenFile(item.path)
  }

  return {
    t,
    locale,
    summary,
    changeItems,
    hasUnsavedOpenTabs,
    status,
    branch,
    branches,
    logBranch,
    isBranchBusy,
    branchBlockedReason,
    branchOptions,
    newBranchName,
    setNewBranchName,
    pendingBranchAction,
    createBranch,
    switchBranch,
    selectedItem,
    diffPreview,
    isLoadingDiff,
    diffError,
    diffRows,
    commitDiffPreview,
    isLoadingCommitDiff,
    commitDiffError,
    commitDiffRows,
    logSearch,
    setLogSearch,
    isLoadingLog,
    gitLogError,
    filteredCommits,
    selectedCommit,
    selectedCommitSha,
    setSelectedCommitSha,
    setSelectedLogBranch,
    pendingFileAction,
    openChange,
    runFileAction,
  }
}

export type WorkbenchChangesPanelController = ReturnType<typeof useWorkbenchChangesPanel>
