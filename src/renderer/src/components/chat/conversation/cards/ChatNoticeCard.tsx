import { memo, type ReactElement, type ReactNode } from 'react'

import { type ChatRuntimeState } from '@hooks/chat'
import type { ChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import { getChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import { ChatInteractionNotice } from '@components/business/chat'
import { useI18n } from '@/i18n'

interface ChatNoticeCardProps {
  runtime: ChatRuntimeState
  notice?: LooseOptional<ChatNoticeMeta>
  actions?: ReactNode
}

function ChatNoticeCardInner({
  runtime,
  notice: overrideNotice,
  actions,
}: ChatNoticeCardProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const notice = overrideNotice ?? getChatNoticeMeta(runtime, t)

  if (!notice) return null

  return (
    <ChatInteractionNotice
      tone={notice.tone}
      title={notice.title}
      description={notice.description}
      actions={actions}
    />
  )
}

export const ChatNoticeCard = memo(ChatNoticeCardInner)
ChatNoticeCard.displayName = 'ChatNoticeCard'
