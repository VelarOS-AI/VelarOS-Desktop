import { type ComponentProps, type ReactElement, type ReactNode } from 'react'

import { cn } from '@velaros/ui/lib/cn'
import { ActionCard } from '@velaros/ui/product/layout/ActionCard'

export type InteractionSuggestionCardProps = ComponentProps<typeof ActionCard>

/**
 * 对话内 ActionCard 建议卡（工具安装、工作区切换、记忆保存等）的统一壳层。
 * 保持 `.velar-action-card-flat` 与 ActionCard 默认布局一致。
 */
export function InteractionSuggestionCard({
  className,
  ...props
}: InteractionSuggestionCardProps): ReactElement {
  return <ActionCard className={cn('velar-action-card-flat', className)} {...props} />
}

export type InteractionSuggestionActionsProps = {
  children: ReactNode
}

/** 建议卡操作区容器（语义别名，便于组件库文档）。 */
export function InteractionSuggestionActions({
  children,
}: InteractionSuggestionActionsProps): ReactElement {
  return <>{children}</>
}
