import { memo, type ReactElement, type ReactNode } from 'react'

import type { ChatNoticeMeta } from '@velaros/conversation-ui'
import { getChatNoticeMeta } from '@velaros/conversation-ui'

import { ChatInteractionNotice } from '@components/business/chat'
import { type ChatRuntimeState } from '@hooks/chat'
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
  const { locale } = useI18n()
  const notice = overrideNotice ?? getChatNoticeMeta(runtime, locale)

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
