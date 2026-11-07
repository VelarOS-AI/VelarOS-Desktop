import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { resolveFeatureSelection } from '@/features/features/featureSelection.utils'
import { preloadChatComposerFeatures } from '@/hooks/chat/composer/useChatComposerDraftState'
import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import { getChatState } from '@/hooks/chat/runtime/models/chatStore'
import { getSelectedChatSession } from '@/hooks/chat/state/session/chatSessionSelection.pure'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'
import { PagePathById } from '@/pages/registry/pageRegistry'

const ProblemFeedbackFeatureName = '@velaros-ai/skill-problem-feedback'

/** 创建独立反馈会话并预选当前安装代次，失败在账户页可见。 */
export function useAgentFeedback(): {
  opening: boolean
  disabled: boolean
  open: () => Promise<void>
} {
  const navigate = useNavigate()
  const sessions = useChatSessionList()
  const { locale, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const [opening, setOpening] = useState(false)
  const pending = useRef(false)

  const open = async (): Promise<void> => {
    if (pending.current || !sessions.diskSessionHydrated) return
    pending.current = true
    setOpening(true)
    try {
      const features = Result.unwrap(await rendererIpc.settings.listFeatures())
      const feature = features.find(
        (entry) => entry.builtin && entry.enabled && entry.id === ProblemFeedbackFeatureName
      )
      if (!feature?.generation)
        throw new RendererError(tLatest.current('account.feedbackAgentUnavailable'))
      const folderId = sessions.startNewFolder({
        title: tLatest.current('account.feedbackAgentFolder'),
      })
      const created = await sessions.addWorkspaceToFolder(folderId, WorkspaceSpaceKind.System, {
        forceNew: true,
      })
      const session = getSelectedChatSession(getChatState())
      if (!created || !session || session.folderId !== folderId)
        throw new RendererError(tLatest.current('account.feedbackAgentFailed'))
      preloadChatComposerFeatures(
        session.id,
        resolveFeatureSelection(features, [], [feature.generation])
      )
      await navigate(PagePathById.chat)
    } catch (error) {
      Log.tag('AgentFeedback').caught('Open Agent feedback conversation failed', error)
      messageLatest.current.error({
        title: tLatest.current('account.feedbackAgentFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    } finally {
      pending.current = false
      setOpening(false)
    }
  }
  return { opening, disabled: opening || !sessions.diskSessionHydrated, open }
}
