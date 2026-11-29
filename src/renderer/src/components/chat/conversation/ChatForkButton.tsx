/** 已完成回答页脚的会话分支操作。 */
import { ArrowsSplitIcon } from '@phosphor-icons/react/dist/csr/ArrowsSplit'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { useForkChatSession } from '@/features/chat/hooks/useForkChatSession'
import { useI18n } from '@/i18n/core/I18nContext'

export function ChatForkButton({
  sessionId,
  messageId,
}: {
  sessionId: string
  messageId: string
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const { canFork, isForking, fork } = useForkChatSession(sessionId, messageId)
  if (!canFork) return null

  return (
    <IconButton
      size="icon-sm"
      label={t('chat.forkAnswer')}
      disabled={isForking}
      onClick={() => void fork()}
    >
      <ArrowsSplitIcon size={16} />
    </IconButton>
  )
}
