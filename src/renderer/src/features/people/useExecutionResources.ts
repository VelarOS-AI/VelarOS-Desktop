// 普通工作区与人员共用执行资源；选择目录或页面不会创建其他会话。
import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError, createAbortError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { userFacingError } from '@shared/UserFacingError'
import { getActiveProjectWorkspaceRootPath } from '@/features/project/activeProjectRoot'
import {
  getChatState,
  updateChatSession,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import {
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from '@/hooks/workspace/sessionWorkspace/persistedWorkspace'
import { rendererIpc } from '@/ipc'

export function useExecutionResources(sessionId: string) {
  const session = useChatStore((state) =>
    state.chat.sessions.find((entry) => entry.id === sessionId)
  )
  // @arch-guard:suspend code-style/prefer-meaningful-use-memo 理由：异步结果以此引用核验会话与身份代次；普通重渲染不能取消正在进行的资源操作。
  const scope = useMemo(
    () => ({ sessionId, personId: session?.personId }),
    [sessionId, session?.personId]
  )
  const currentScope = useRef<Nullable<typeof scope>>(null)
  const pending = useRef<Nullable<{ scope: typeof scope }>>(null)
  const [busyScope, setBusyScope] = useState<Nullable<typeof scope>>(null)
  const [failure, setFailure] = useState<Nullable<{ scope: typeof scope; error: AppError }>>(null)
  useLayoutEffect(() => {
    currentScope.current = scope
    return () => {
      currentScope.current = null
    }
  }, [scope])

  const assertCurrent = (): void => {
    const current = getChatState().sessions.find((entry) => entry.id === scope.sessionId)
    if (
      currentScope.current !== scope ||
      !current ||
      current.personId === undefined ||
      current.personId !== scope.personId
    )
      throw createAbortError()
  }
  const mutate = async (operation: () => Promise<void>): Promise<boolean> => {
    if (pending.current?.scope === scope) return false
    const request = { scope }
    pending.current = request
    setBusyScope(scope)
    setFailure(null)
    try {
      assertCurrent()
      await operation()
      return true
    } catch (failure) {
      Log.tag('ExecutionResources').caught('Execution resource selection failed', failure)
      if (currentScope.current === scope)
        setFailure({ scope, error: AppError.from(failure, 'IPC') })
      return false
    } finally {
      if (pending.current === request) {
        pending.current = null
        setBusyScope((current) => (current === scope ? null : current))
      }
    }
  }
  const showFiles = (): void => {
    assertCurrent()
    updateChatSession(sessionId, (current) => ({ ...current, resourceView: 'files' }))
  }
  const assertResourcesMutable = (): void => {
    assertCurrent()
    const current = getChatState().sessions.find((entry) => entry.id === sessionId)!
    if (current.messages.length || current.isStreaming)
      throw userFacingError('CONFLICT', 'Choose resources before starting this work.', {
        key: 'errors.people.resourceLocked',
      })
  }
  const chooseDirectory = (): Promise<boolean> =>
    mutate(async () => {
      assertResourcesMutable()
      const path = Result.unwrap(await rendererIpc.system.pickDirectory())
      assertCurrent()
      if (!path) return
      assertResourcesMutable()
      const overview = Result.unwrap(
        await rendererIpc.project.addProjectRoot(sessionId, path, { activate: true })
      )
      assertCurrent()
      assertResourcesMutable()
      const rootPath = getActiveProjectWorkspaceRootPath(overview)
      if (!rootPath)
        throw userFacingError('NOT_FOUND', 'The selected directory is unavailable.', {
          key: 'errors.people.resourceUnavailable',
        })
      persistSessionWorkspace(sessionId, toPersistedSessionWorkspace(overview))
      updateChatSession(sessionId, (entry) => ({
        ...entry,
        rootPath,
        space: WorkspaceSpaceKind.Project,
        resourceView: 'files',
        workspaceVersion: entry.workspaceVersion + 1,
      }))
    })
  const openBrowser = (url: string): Promise<boolean> =>
    mutate(async () => {
      const overview = Result.unwrap(await rendererIpc.browser.enterBrowserSite(sessionId, url))
      assertCurrent()
      const browserSiteUrl = overview.browserSiteContext?.url
      if (!browserSiteUrl)
        throw userFacingError('NOT_FOUND', 'The selected web page is unavailable.', {
          key: 'errors.people.browserUnavailable',
        })
      const previous = loadPersistedSessionWorkspace(sessionId)
      persistSessionWorkspace(sessionId, { ...previous, ...toPersistedSessionWorkspace(overview) })
      updateChatSession(sessionId, (entry) => ({
        ...entry,
        browserSiteUrl,
        resourceView: 'browser',
      }))
    })
  return {
    session,
    busy: busyScope === scope,
    error: failure?.scope === scope ? failure.error : null,
    chooseDirectory,
    showFiles,
    openBrowser,
  }
}
