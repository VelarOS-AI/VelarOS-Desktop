import { useEffect, useRef, useState } from 'react'
import type { AppLocale, UserActionCard, UserActionCardResult } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { translateMessage } from '@/i18n/core/i18n.shared'
import { shouldRequestGoalModePreflight } from '@/utils/chat/goalModePromptIntent.utils'

interface ResolveGoalModeInput {
  input: string
  goalMode: boolean
}

interface UseGoalModePreflightOptions {
  locale: AppLocale
  scopeKey: string
}

interface PendingGoalModePreflight {
  cardId: string
  scopeKey: string
  resolve: (goalMode: Nullable<boolean>) => void
}

interface ScopedGoalModePreflightCard {
  scopeKey: string
  card: UserActionCard
}

interface UseGoalModePreflightResult {
  goalModePreflightCard: Nullable<UserActionCard>
  isGoalModePreflightPending: boolean
  resolveGoalModePreflightCard: (result: UserActionCardResult) => void
  resolveGoalModeBeforeSend: (input: ResolveGoalModeInput) => Promise<Nullable<boolean>>
}

function buildGoalModePreflightCard(locale: AppLocale): UserActionCard {
  const createdAt = Date.now()
  return {
    id: `goal-mode-preflight-${crypto.randomUUID()}`,
    title: translateMessage(locale, 'chat.goalModePreflightTitle'),
    description: translateMessage(locale, 'chat.goalModePreflightDescription'),
    tone: 'warning',
    icon: 'target',
    blocking: true,
    createdAt,
    actions: [
      {
        kind: 'acknowledge',
        label: translateMessage(locale, 'chat.goalModePreflightEnable'),
        completedLabel: translateMessage(locale, 'chat.goalModePreflightEnabled'),
        completedDescription: translateMessage(locale, 'chat.goalModePreflightEnabledDescription'),
        icon: 'confirm',
        disableAfterClick: true,
      },
      {
        kind: 'reject',
        label: translateMessage(locale, 'chat.goalModePreflightCancel'),
        icon: 'reject',
        disableAfterClick: false,
      },
    ],
  }
}

export function useGoalModePreflight({
  locale,
  scopeKey,
}: UseGoalModePreflightOptions): UseGoalModePreflightResult {
  const pendingRef = useRef<Nullable<PendingGoalModePreflight>>(null)
  const [cardState, setCardState] = useState<Nullable<ScopedGoalModePreflightCard>>(null)
  const goalModePreflightCard = cardState?.scopeKey === scopeKey ? cardState.card : null

  const finishPending = useMemoizedFn((goalMode: Nullable<boolean>): void => {
    const pending = pendingRef.current
    if (!pending) return

    pendingRef.current = null
    setCardState((current) => (current?.scopeKey === pending.scopeKey ? null : current))
    pending.resolve(goalMode)
  })

  const resolveGoalModePreflightCard = useMemoizedFn((result: UserActionCardResult): void => {
    const pending = pendingRef.current
    if (!pending || pending.scopeKey !== scopeKey || result.cardId !== pending.cardId) return

    finishPending(result.approved && result.actionKind === 'acknowledge' ? true : null)
  })

  const resolveGoalModeBeforeSend = useMemoizedFn(
    async ({ input, goalMode }: ResolveGoalModeInput): Promise<Nullable<boolean>> => {
      if (!shouldRequestGoalModePreflight({ input, goalMode })) return goalMode

      finishPending(null)

      const card = buildGoalModePreflightCard(locale)
      setCardState({ scopeKey, card })

      return new Promise<Nullable<boolean>>((resolve) => {
        pendingRef.current = {
          cardId: card.id,
          scopeKey,
          resolve,
        }
      })
    }
  )

  useEffect(() => () => finishPending(null), [scopeKey, finishPending])

  return {
    goalModePreflightCard,
    isGoalModePreflightPending: !!goalModePreflightCard,
    resolveGoalModePreflightCard,
    resolveGoalModeBeforeSend,
  }
}
