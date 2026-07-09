import { useCallback, useEffect, useRef, useState } from 'react'

import { Result } from '@velaros/core/result'
import type { WorkspaceGitLogEntry } from '@velaros/core/types'

import {
  buildWorkbenchUnifiedDiffRows,
  type WorkbenchUnifiedDiffRow,
} from '@/features/workbench/models/git/workbenchGitDiffModel'
import { rendererIpc } from '@/ipc'

const FILE_HISTORY_COMMIT_LIMIT = 60
const FILE_HISTORY_DIFF_MAX_CHARS = 60_000

export interface WorkbenchFileGitHistory {
  commits: WorkspaceGitLogEntry[]
  isLoadingLog: boolean
  logError: Nullable<string>
  selectedSha: Nullable<string>
  selectCommit: (sha: Nullable<string>) => void
  diffRows: WorkbenchUnifiedDiffRow[]
  isLoadingDiff: boolean
  diffError: Nullable<string>
  diffTruncated: boolean
}

/** 拉取单个文件的 Git 历史（`git log --follow -- <path>`）及所选提交对该文件的 diff。 */
export function useWorkbenchFileGitHistory({
  sessionId,
  projectRoot,
  path,
  enabled,
}: {
  sessionId: Nullable<string>
  projectRoot: string
  path: Nullable<string>
  enabled: boolean
}): WorkbenchFileGitHistory {
  const [commits, setCommits] = useState<WorkspaceGitLogEntry[]>([])
  const [isLoadingLog, setIsLoadingLog] = useState(false)
  const [logError, setLogError] = useState<Nullable<string>>(null)
  const [selectedSha, setSelectedSha] = useState<Nullable<string>>(null)
  const [diffRows, setDiffRows] = useState<WorkbenchUnifiedDiffRow[]>([])
  const [isLoadingDiff, setIsLoadingDiff] = useState(false)
  const [diffError, setDiffError] = useState<Nullable<string>>(null)
  const [diffTruncated, setDiffTruncated] = useState(false)
  const logGenerationRef = useRef(0)
  const diffGenerationRef = useRef(0)

  useEffect(() => {
    if (!enabled || !sessionId || !path) {
      setCommits([])
      setSelectedSha(null)
      setLogError(null)
      return
    }

    const generation = ++logGenerationRef.current
    setIsLoadingLog(true)
    setLogError(null)

    void (async () => {
      try {
        const result = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitLog(sessionId, {
            path,
            limit: FILE_HISTORY_COMMIT_LIMIT,
          })
        )
        if (generation !== logGenerationRef.current) return

        setCommits(result.commits)
        setSelectedSha(result.commits[0]?.sha ?? null)
      } catch (error) {
        if (generation !== logGenerationRef.current) return

        setCommits([])
        setSelectedSha(null)
        setLogError(AppError.getMessage(error))
      } finally {
        if (generation === logGenerationRef.current) setIsLoadingLog(false)
      }
    })()
  }, [enabled, path, projectRoot, sessionId])

  useEffect(() => {
    if (!enabled || !sessionId || !path || !selectedSha) {
      setDiffRows([])
      setDiffError(null)
      setDiffTruncated(false)
      return
    }

    const generation = ++diffGenerationRef.current
    setIsLoadingDiff(true)
    setDiffError(null)

    void (async () => {
      try {
        const result = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitDiff(sessionId, {
            rootPath: projectRoot,
            commitSha: selectedSha,
            path,
            maxChars: FILE_HISTORY_DIFF_MAX_CHARS,
          })
        )
        if (generation !== diffGenerationRef.current) return

        setDiffRows(buildWorkbenchUnifiedDiffRows(result.diff))
        setDiffTruncated(result.truncated)
      } catch (error) {
        if (generation !== diffGenerationRef.current) return

        setDiffRows([])
        setDiffTruncated(false)
        setDiffError(AppError.getMessage(error))
      } finally {
        if (generation === diffGenerationRef.current) setIsLoadingDiff(false)
      }
    })()
  }, [enabled, path, projectRoot, selectedSha, sessionId])

  const selectCommit = useCallback((sha: Nullable<string>): void => {
    setSelectedSha(sha)
  }, [])

  return {
    commits,
    isLoadingLog,
    logError,
    selectedSha,
    selectCommit,
    diffRows,
    isLoadingDiff,
    diffError,
    diffTruncated,
  }
}
