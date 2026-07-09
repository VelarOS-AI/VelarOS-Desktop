import { useEffect, useState } from 'react'

import { Result } from '@velaros/core/result'
import type { SystemWorkspaceGitDiffResult } from '@velaros/core/types'

import { useMonotonicAsyncRequest } from '@hooks/generic'
import { buildWorkbenchUntrackedPreviewDiff } from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'
import { rendererIpc } from '@/ipc'

export interface WorkbenchEditorDiffPreview {
  path: string
  scope: SystemWorkspaceGitDiffResult['scope'] | 'untracked'
  diff: string
  truncated: boolean
}

export interface WorkbenchGitDiffPreviewState {
  preview: Nullable<WorkbenchEditorDiffPreview>
  isLoading: boolean
  error: Nullable<string>
}

export function useWorkbenchGitDiffPreview({
  item,
  projectRoot,
  sessionId,
}: {
  item: WorkbenchGitChangeItem
  projectRoot: string
  sessionId: string
}): WorkbenchGitDiffPreviewState {
  const [preview, setPreview] = useState<Nullable<WorkbenchEditorDiffPreview>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  useEffect(() => {
    const generation = start()

    async function loadDiff(): Promise<void> {
      setIsLoading(true)
      setError(null)

      try {
        if (item.group === 'untracked') {
          const file = Result.unwrap(
            await rendererIpc.workbench.readWorkbenchFile({
              projectRoot,
              path: item.path,
              maxChars: 80_000,
            })
          )

          if (!isActive(generation)) return

          setPreview({
            path: item.path,
            scope: 'untracked',
            diff: buildWorkbenchUntrackedPreviewDiff(file.content),
            truncated: file.truncated,
          })
          return
        }

        const result = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitDiff(sessionId, {
            rootPath: projectRoot,
            path: item.path,
            originalPath: item.originalPath,
            staged: item.group === 'staged',
            maxChars: 80_000,
          })
        )

        if (!isActive(generation)) return

        setPreview({
          path: item.path,
          scope: result.scope,
          diff: result.diff,
          truncated: result.truncated,
        })
      } catch (loadError) {
        if (!isActive(generation)) return

        setPreview(null)
        setError(AppError.getMessage(loadError))
      } finally {
        completeIfActive(generation, () => setIsLoading(false))
      }
    }

    void loadDiff()
    return () => {
      abandonInFlightRequests()
    }
  }, [
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    item.group,
    item.originalPath,
    item.path,
    projectRoot,
    sessionId,
    start,
  ])

  return { preview, isLoading, error }
}
