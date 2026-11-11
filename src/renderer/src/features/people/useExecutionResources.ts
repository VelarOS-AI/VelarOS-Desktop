import { useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { getDisplayedChatSession } from '@/hooks/chat/runtime/models/chatStore'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

export function useExecutionResources() {
  const { session, actions } = useChatAppShell()
  const view = useSessionWorkspace(session.currentSessionId, session.hasConversation)
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [busySessionId, setBusySessionId] = useState<Nullable<string>>(null)
  const perform = async (operation: () => Promise<void | boolean>): Promise<boolean> => {
    const id = session.currentSessionId
    setBusySessionId(id)
    try {
      return (await operation()) !== false
    } catch (error) {
      Log.tag('SessionResources').caught('操作会话资源失败', error)
      if (getDisplayedChatSession().id === id)
        messageLatest.current.error({
          title: tLatest.current('workspace.operationFailed'),
          description: translateAppErrorMessage(locale, error),
        })
      return false
    } finally {
      setBusySessionId((current) => (current === id ? null : current))
    }
  }
  return {
    ...view,
    busy: busySessionId === session.currentSessionId,
    showBrowser: () =>
      perform(async () => {
        const id = actions.ensureCurrentSession()
        Result.unwrap(await rendererIpc.browser.showSessionWindow(id))
      }),
    addProject: () =>
      perform(async () => {
        const path = Result.unwrap(await rendererIpc.system.pickDirectory())
        if (!path || getDisplayedChatSession().id !== session.currentSessionId) return false
        const id = actions.ensureCurrentSession()
        Result.unwrap(await rendererIpc.project.addProjectRoot(id, path, { activate: true }))
      }),
    selectProject: (path: string) =>
      perform(async () => {
        Result.unwrap(
          await rendererIpc.project.setActiveProjectRoot(session.currentSessionId, path)
        )
      }),
    clearProject: () =>
      perform(async () => {
        Result.unwrap(await rendererIpc.project.clearActiveProjectRoot(session.currentSessionId))
      }),
    removeProject: (path: string) =>
      perform(async () => {
        Result.unwrap(await rendererIpc.project.removeProjectRoot(session.currentSessionId, path))
      }),
  }
}
