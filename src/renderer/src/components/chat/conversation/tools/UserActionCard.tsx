import type { ReactElement } from 'react'

import {
  UserActionCard as UserActionCardContent,
  type UserActionResolution,
} from '@velaros-ai/ui/conversation'
import type { UserActionCard as UserActionCardData } from '@velaros-ai/ui/conversation/contracts'

import { useUserActionCardViewModel } from '@/hooks/chat/messages/useUserActionCardViewModel'

export type { UserActionResolution }

/**
 * UserActionCard 宿主容器（投影装配点）：调 `useUserActionCardViewModel`（有状态半壁——超时 / 表单校验）
 * 产出 `UserActionCardView`，注入包内纯渲染件 `@velaros-ai/ui/conversation` UserActionCard。会话坞上的
 * 预检卡用它。
 */
export function UserActionCard({
  card,
  onActionComplete,
  onDismiss,
  onOpenArtifact,
  disabled = false,
  sessionId,
}: {
  card: UserActionCardData
  onActionComplete?: (resolution: UserActionResolution) => void | Promise<void>
  onDismiss?: () => void
  onOpenArtifact?: (path: string) => unknown
  disabled?: boolean
  sessionId: string
}): ReactElement {
  const view = useUserActionCardViewModel({
    card,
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
