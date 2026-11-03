import { type MutableRefObject, useEffect } from 'react'
import type { DesktopProjectFilesChangedEvent } from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface UseWorkspaceFilesChangedRefreshOptions {
  sessionId?: LooseOptional<string>
  rootPath?: LooseOptional<string>
  enabled?: boolean
  refreshInFlightRef?: MutableRefObject<boolean>
  onChanged: (event: DesktopProjectFilesChangedEvent) => void | Promise<void>
}

function normalizeRootPath(path: LooseOptional<string>): Nullable<string> {
  const normalized = path?.trim().replace(/\\/g, '/').replace(/\/+$/, '') ?? ''
  return normalized ? normalized : null
}

export function useWorkspaceFilesChangedRefresh({
  sessionId,
  rootPath,
  enabled = true,
  refreshInFlightRef,
  onChanged,
}: UseWorkspaceFilesChangedRefreshOptions): void {
  const handleChanged = useMemoizedFn((event: DesktopProjectFilesChangedEvent): void => {
    if (!enabled || refreshInFlightRef?.current) return

    const scopedSessionId = sessionId?.trim() || null
    if (scopedSessionId && !event.sessionIds.includes(scopedSessionId)) return

    const scopedRootPath = normalizeRootPath(rootPath)
    if (scopedRootPath && normalizeRootPath(event.rootPath) !== scopedRootPath) return

    void onChanged(event)
  })

  useEffect(() => rendererIpc.project.onProjectFilesChanged(handleChanged), [handleChanged])

  useEffect(() => {
    if (!enabled || !sessionId || !rootPath) return
    const request = { sessionId, projectRoot: rootPath, subscriptionId: crypto.randomUUID() }
    const started = rendererIpc.project
      .setProjectFileWatch({ ...request, enabled: true })
      .then((result) => {
        Result.unwrap(result)
      })
      .catch((error: unknown) => {
        Log.tag('WorkspaceFileWatch').caught('无法监听工作区文件变化', error)
      })
    return () => {
      void started
        .then(async () => {
          Result.unwrap(
            await rendererIpc.project.setProjectFileWatch({ ...request, enabled: false })
          )
        })
        .catch((error: unknown) => {
          Log.tag('WorkspaceFileWatch').caught('无法释放工作区文件监听', error)
        })
    }
  }, [enabled, rootPath, sessionId])
}
