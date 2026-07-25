import { useEffect, useRef, useState } from 'react'
import type { AppLocale, UserActionCard, UserActionCardResult } from '@velaros-ai/core/types'

import { useMemoizedFn } from '@hooks/generic'
import { shouldRequestGoalModePreflight } from '@utils/chat/planModePromptIntent.utils'
import { translateMessage } from '@/i18n'

interface ResolveGoalModeInput {
  input: string
  goalMode: boolean
}

interface UseGoalModePreflightOptions {
  enabled?: boolean
  locale: AppLocale
  scopeKey?: LooseOptional<string>
}

interface PendingGoalModePreflight {
  cardId: string
  scopeKey: string
  resolve: (enableGoalMode: boolean) => void
}

interface ScopedGoalModePreflightCard {
  scopeKey: string
  card: UserActionCard
}

interface UseGoalModePreflightResult {
  goalModePreflightCard: Nullable<UserActionCard>
  isGoalModePreflightPending: boolean
  resolveGoalModePreflightCard: (result: UserActionCardResult) => void
  resolveGoalModeBeforeSend: (input: ResolveGoalModeInput) => Promise<boolean>
}

function buildGoalModePreflightCard(locale: AppLocale): UserActionCard {
  const createdAt = Date.now()
  return {
    id: `goal-mode-preflight-${createdAt}`,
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
  enabled = true,
  locale,
  scopeKey = 'session',
}: UseGoalModePreflightOptions): UseGoalModePreflightResult {
  const activeScopeKey = scopeKey?.trim() || 'session'
  const pendingRef = useRef<Nullable<PendingGoalModePreflight>>(null)
  const [cardState, setCardState] = useState<Nullable<ScopedGoalModePreflightCard>>(null)
  const goalModePreflightCard =
    cardState?.scopeKey === activeScopeKey ? cardState.card : null

  const finishPending = useMemoizedFn((enableGoalMode: boolean): void => {
    const pending = pendingRef.current
    if (!pending) return

    pendingRef.current = null
    setCardState((current) => (current?.scopeKey === pending.scopeKey ? null : current))
    pending.resolve(enableGoalMode)
  })

  const resolveGoalModePreflightCard = useMemoizedFn((result: UserActionCardResult): void => {
    const pending = pendingRef.current
    if (!pending || result.cardId !== pending.cardId) return

    finishPending(result.approved && result.actionKind === 'acknowledge')
  })

  const resolveGoalModeBeforeSend = useMemoizedFn(
    async ({ input, goalMode }: ResolveGoalModeInput): Promise<boolean> => {
      if (!shouldRequestGoalModePreflight({ input, goalMode, enabled })) return goalMode

      finishPending(false)

      const card = buildGoalModePreflightCard(locale)
      setCardState({ scopeKey: activeScopeKey, card })

      const enableGoalMode = await new Promise<boolean>((resolve) => {
        pendingRef.current = {
          cardId: card.id,
          scopeKey: activeScopeKey,
          resolve,
        }
      })

      return enableGoalMode ? true : goalMode
    }
  )

  useEffect(() => {
    if (!enabled) {
      finishPending(false)
    }
  }, [enabled, finishPending])

  useEffect(() => {
    finishPending(false)
  }, [activeScopeKey, finishPending])

  useEffect(() => () => finishPending(false), [finishPending])

  return {
    goalModePreflightCard,
    isGoalModePreflightPending: !!goalModePreflightCard,
    resolveGoalModePreflightCard,
    resolveGoalModeBeforeSend,
  }
}
