import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { resolveSkillSelection } from '@/features/skills/skillSelection.utils'
import { preloadChatComposerSkills } from '@/hooks/chat/composer/useChatComposerDraftState'
import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import { getChatState } from '@/hooks/chat/runtime/models/chatStore'
import { getActiveSessionOrNull } from '@/hooks/chat/state/session/chatSessionPersistence'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'
import { getPagePath } from '@/utils/app/layout.utils'

const ProblemFeedbackSkillName = '@velaros-ai/skill-problem-feedback'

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
      const skills = Result.unwrap(await rendererIpc.settings.listSkills())
      const skill = skills.find(
        (entry) => entry.builtin && entry.manifest.name === ProblemFeedbackSkillName
      )
      if (!skill) throw new RendererError(tLatest.current('account.feedbackAgentUnavailable'))
      const folderId = sessions.startNewFolder({
        title: tLatest.current('account.feedbackAgentFolder'),
      })
      const created = await sessions.addWorkspaceToFolder(folderId, WorkspaceSpaceKind.System, {
        forceNew: true,
      })
      const session = getActiveSessionOrNull(getChatState())
      if (!created || !session || session.folderId !== folderId)
        throw new RendererError(tLatest.current('account.feedbackAgentFailed'))
      preloadChatComposerSkills(session.id, resolveSkillSelection(skills, [], [skill.generation]))
      await navigate(getPagePath('chat'))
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
