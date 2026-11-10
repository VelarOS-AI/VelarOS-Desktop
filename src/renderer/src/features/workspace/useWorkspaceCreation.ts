// 普通工作区沿用现有资源准入与会话登记；过期创建不能发布到新的账号或分组。
import { useEffect, useRef, useState } from 'react'
import type { DesktopSpaceOverview } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError, createAbortError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import type { SpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { userFacingError } from '@shared/UserFacingError'
import { startChatSession } from '@/hooks/chat/state/session/chatSessionCreation'
import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { persistSessionWorkspaceOverview } from '@/hooks/workspace/sessionWorkspace/sessionSync'
import { rendererIpc } from '@/ipc'

interface WorkspaceCreation {
  busy: boolean
  error: Nullable<AppError>
  createWorkspace: (space: SpaceDescriptor, url?: string) => Promise<boolean>
}

export function useWorkspaceCreation(folderId?: string): WorkspaceCreation {
  const requests = useMonotonicAsyncRequest()
  const { abandonInFlightRequests } = requests
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Nullable<AppError>>(null)

  useEffect(() => {
    const invalidate = (): void => {
      abandonInFlightRequests()
      pending.current = false
      setBusy(false)
      setError(null)
    }
    invalidate()
    const unsubscribeAccount = rendererIpc.app.account.onCloudAccountSnapshotChanged(invalidate)
    const unsubscribeInvalidated =
      rendererIpc.app.account.onCloudAccountSessionInvalidated(invalidate)
    return () => {
      abandonInFlightRequests()
      pending.current = false
      unsubscribeAccount()
      unsubscribeInvalidated()
    }
  }, [folderId, abandonInFlightRequests])

  const createWorkspace = async (space: SpaceDescriptor, url?: string): Promise<boolean> => {
    if (pending.current) return false
    pending.current = true
    const generation = requests.start()
    setBusy(true)
    setError(null)
    const assertCurrent = (): void => {
      if (!requests.isActive(generation)) throw createAbortError()
    }
    try {
      const id = crypto.randomUUID()
      let overview: Nullable<DesktopSpaceOverview> = null
      let projectRef: Nullable<string> = null
      let browserSiteUrl: Nullable<string> = null
      if (space.binding === 'root') {
        const directory = Result.unwrap(await rendererIpc.system.pickDirectory())
        assertCurrent()
        if (!directory) return false
        overview = Result.unwrap(
          await rendererIpc.project.addProjectRoot(id, directory, { activate: true })
        )
        assertCurrent()
        projectRef = overview.activeProjectRoot
        if (!projectRef)
          throw userFacingError('NOT_FOUND', 'The selected project directory is unavailable.', {
            key: 'errors.people.resourceUnavailable',
          })
      } else if (space.binding === 'site') {
        if (!url?.trim())
          throw userFacingError('VALIDATION', 'A browser workspace requires a URL.', {
            key: 'workspace.browserUrlRequired',
          })
        overview = Result.unwrap(await rendererIpc.browser.enterBrowserSite(id, url.trim()))
        assertCurrent()
        browserSiteUrl = overview.browserSiteContext?.url ?? null
        if (!browserSiteUrl)
          throw userFacingError('NOT_FOUND', 'The selected web page is unavailable.', {
            key: 'errors.people.browserUnavailable',
          })
      }
      assertCurrent()
      if (overview) persistSessionWorkspaceOverview(id, overview)
      startChatSession({
        id,
        personId: null,
        folderId,
        space: space.id,
        projectRef,
        browserSiteUrl,
      })
      return true
    } catch (failure) {
      Log.tag('WorkspaceCreation').caught('Failed to create workspace', failure)
      if (requests.isActive(generation)) setError(AppError.from(failure, 'IPC'))
      return false
    } finally {
      requests.completeIfActive(generation, () => {
        pending.current = false
        setBusy(false)
      })
    }
  }

  return { busy, error, createWorkspace }
}
