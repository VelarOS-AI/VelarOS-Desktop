import { type MutableRefObject, useEffect } from 'react'
import type { DesktopProjectFilesChangedEvent } from '@velaros/ipc'

import { useMemoizedFn } from '@/hooks/generic'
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
}
