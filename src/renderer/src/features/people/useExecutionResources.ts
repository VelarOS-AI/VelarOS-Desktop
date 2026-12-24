import { useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { featureCatalogStore } from '@/features/features/featureCatalogStore'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { getDisplayedChatSession } from '@/hooks/chat/runtime/models/chatStore'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

export function useExecutionResources(projectsEnabled: boolean) {
  const { session, actions } = useChatAppShell()
  const view = useSessionWorkspace(
    session.currentSessionId,
    projectsEnabled && session.hasConversation
  )
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [busySessionId, setBusySessionId] = useState<Nullable<string>>(null)
  const [recentProjects, setRecentProjects] = useState<string[]>([])
  const perform = async (
    featureId: string,
    operation: () => Promise<void | boolean>
  ): Promise<boolean> => {
    if (!featureCatalogStore.isEnabled(featureId)) return false
    const id = session.currentSessionId
    setBusySessionId(id)
    try {
      const result = await operation()
      return (
        result !== false &&
        getDisplayedChatSession().id === id &&
        featureCatalogStore.isEnabled(featureId)
      )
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
    recentProjects,
    loadRecentProjects: () =>
      perform(DesktopFeatureIds.project, async () => {
        setRecentProjects(Result.unwrap(await rendererIpc.project.listRecentProjects()))
      }),
    toggleBrowser: () =>
      perform(DesktopFeatureIds.browser, async () => {
        const id = actions.ensureCurrentSession()
        Result.unwrap(await rendererIpc.browser.toggleSessionWindow(id))
      }),
    addProject: () =>
      perform(DesktopFeatureIds.project, async () => {
        const path = Result.unwrap(await rendererIpc.system.pickDirectory())
        if (
          !path ||
          !featureCatalogStore.isEnabled(DesktopFeatureIds.project) ||
          getDisplayedChatSession().id !== session.currentSessionId
        )
          return false
        const id = actions.ensureCurrentSession()
        Result.unwrap(await rendererIpc.project.addProjectRoot(id, path, { activate: true }))
      }),
    selectProject: (path: string) =>
      perform(DesktopFeatureIds.project, async () => {
        const id = actions.ensureCurrentSession()
        Result.unwrap(await rendererIpc.project.setActiveProjectRoot(id, path))
      }),
    removeProject: (path: string) =>
      perform(DesktopFeatureIds.project, async () => {
        Result.unwrap(await rendererIpc.project.removeProjectRoot(session.currentSessionId, path))
      }),
  }
}
