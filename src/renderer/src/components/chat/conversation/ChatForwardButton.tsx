/** 已完成回答页脚的转发操作：新建空会话并预填接续提示，由用户补充后发送。 */
import { ArrowBendUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowBendUpRight'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useI18n } from '@/i18n/core/I18nContext'
import { PagePathById } from '@/pages/registry/pageRegistry'

import styles from '@/styles/components/chat/conversation/ChatBranch.module.css'

const RUN_MESSAGE_ID = /^conversation:run:([^:]+)/

/** 运行消息 id 形如 conversation:run:<runId>[:<补充消息 id>]，取出 runId。 */
function runIdFromMessageId(messageId: string): Nullable<string> {
  return RUN_MESSAGE_ID.exec(messageId)?.[1] ?? null
}

export function ChatForwardButton({
  sessionId,
  messageId,
}: {
  sessionId: string
  messageId: string
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { actions } = useChatAppShell()
  const canForward = useChatStore((state) => {
    if (!state.diskSessionHydrated) return false
    const session = state.chat.sessions.find((entry) => entry.id === sessionId)
    return Boolean(session && !session.corrupted)
  })
  if (!canForward) return null

  const forward = (): void => {
    const runId = runIdFromMessageId(messageId)
    const initialInput = runId
      ? t('chat.forwardPrompt', { sessionId, runId })
      : t('chat.forwardPromptSessionOnly', { sessionId })
    actions.startNewChat({ initialInput })
    void navigate(PagePathById.chat)
  }

  return (
    <IconButton
      variant="ghost"
      size="icon-sm"
      shape="round"
      className={styles.button}
      label={t('chat.forwardAnswer')}
      onClick={forward}
    >
      <ArrowBendUpRightIcon size={14} aria-hidden />
    </IconButton>
  )
}
