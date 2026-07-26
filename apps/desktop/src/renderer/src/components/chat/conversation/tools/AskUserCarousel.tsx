import {
  AskUserCarousel as AskUserCarouselContent,
  type UserActionResolution,
} from '@velaros-ai/conversation-ui'
import type { ContentBlock } from '@velaros-ai/conversation-ui/contracts'
import type { ReactElement } from 'react'

import { useUserActionCardViewModel } from '@hooks/chat/messages/useUserActionCardViewModel'

/**
 * AskUserCarousel 宿主容器（投影装配点）：调 `useUserActionCardViewModel` 产出 `UserActionCardView`，
 * 注入包内纯渲染件。onDismiss 同时喂 hook（超时处置）与渲染件（关闭按钮）。
 */
export function AskUserCarousel({
  block,
  onActionComplete,
  onDismiss,
  disabled = false,
  sessionId,
}: {
  block: Extract<ContentBlock, { type: 'user-action-card' }>
  onActionComplete?: (resolution: UserActionResolution) => void | Promise<void>
  onDismiss?: () => void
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

  return <AskUserCarouselContent view={view} onDismiss={onDismiss} />
}
