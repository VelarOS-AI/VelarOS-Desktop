import {
  UserActionCard as UserActionCardContent,
  type UserActionResolution,
} from '@velaros-ai/conversation-ui'
import type { ContentBlock } from '@velaros-ai/conversation-ui/contracts'
import type { ReactElement } from 'react'

import { useUserActionCardViewModel } from '@hooks/chat/messages/useUserActionCardViewModel'

export type { UserActionResolution }

/**
 * UserActionCard 宿主容器（投影装配点）：调 `useUserActionCardViewModel`（有状态半壁——localStorage /
 * 超时 / 表单校验）产出 `UserActionCardView`，注入包内纯渲染件 `@velaros-ai/conversation-ui` UserActionCard。
 * 消费方（transcript / MessageContentBlock 等）不变。
 */
export function UserActionCard({
  block,
  onActionComplete,
  onDismiss,
  onOpenArtifact,
  disabled = false,
  sessionId,
}: {
  block: Extract<ContentBlock, { type: 'user-action-card' }>
  onActionComplete?: (resolution: UserActionResolution) => void | Promise<void>
  onDismiss?: () => void
  onOpenArtifact?: (path: string) => unknown
  disabled?: boolean
  sessionId: string
}): ReactElement {
  const view = useUserActionCardViewModel({
    block,
    sessionId,
    disabled,
    onActionComplete,
    onDismiss,
  })

  return (
    <UserActionCardContent
      view={view}
      onOpenArtifact={onOpenArtifact}
      onDismiss={onDismiss}
      disabled={disabled}
    />
  )
}
