import { useEffect, useRef, useState } from 'react'
import type { AppLocale, UserActionCard, UserActionCardResult } from '@velaros-ai/agent/protocol'

import { useMemoizedFn } from '@hooks/generic'
import { shouldRequestGoalModePreflight } from '@utils/chat/planModePromptIntent.utils'
import { translateMessage } from '@/i18n'

interface ResolveGoalModeInput {
  input: string
  goalMode: boolean
}

/**
 * 询问卡的文案覆盖（外部引擎会话用引擎自报的那一份）。
 *
 * 判据：包内文案描述的是 **Velar** 的目标模式（「不会按时间或步骤上限提前停下，可能运行很久
 * 并消耗大量 token 和费用」）。引擎的原生目标面各有各的行为（codex 走线程级 objective，
 * 预算与终止条件都归引擎自己管），照抄 Velar 那句就是又一句反着的承诺。
 * 声明有 label/hint 时就用它们，没有就不覆盖。
 */
interface GoalModePreflightCopy {
  label: string
  hint: string
}

interface UseGoalModePreflightOptions {
  enabled?: boolean
  locale: AppLocale
  /** 缺席 = 用 Velar 自己的文案（Velar 执行链会话）。 */
  copy?: LooseOptional<GoalModePreflightCopy>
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

function buildGoalModePreflightCard(
  locale: AppLocale,
  copy: LooseOptional<GoalModePreflightCopy>
): UserActionCard {
  const createdAt = Date.now()
  // 卡壳（「开启『X』？」「已开启 X」）是 Velar 的界面文案，走键 + 参数；参数与正文来自声明方。
  return {
    id: `goal-mode-preflight-${createdAt}`,
    title: copy
      ? translateMessage(locale, 'chat.engineGoalModePreflightTitle', { mode: copy.label })
      : translateMessage(locale, 'chat.goalModePreflightTitle'),
    description: copy?.hint ?? translateMessage(locale, 'chat.goalModePreflightDescription'),
    tone: 'warning',
    icon: 'target',
    blocking: true,
    createdAt,
    actions: [
      {
        kind: 'acknowledge',
        label: translateMessage(locale, 'chat.goalModePreflightEnable'),
        completedLabel: copy
          ? translateMessage(locale, 'chat.engineGoalModePreflightEnabled', {
              mode: copy.label,
            })
          : translateMessage(locale, 'chat.goalModePreflightEnabled'),
        completedDescription:
          copy?.hint ?? translateMessage(locale, 'chat.goalModePreflightEnabledDescription'),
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
  copy,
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

      const card = buildGoalModePreflightCard(locale, copy)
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
