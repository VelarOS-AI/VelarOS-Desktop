import { useEffect, useRef, useState } from 'react'

import type {
  AppLocale,
  ChatPromptFeatureId,
  UserActionCard,
  UserActionCardResult,
} from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/generic'
import { detectPlanModePromptHint } from '@utils/chat/planModePromptIntent.utils'
import { translateMessage } from '@/i18n'

const PlanModeFeatureId: ChatPromptFeatureId = 'plan'
const PlanModePreflightTimeoutMs = 5000

interface ResolvePromptFeaturesInput {
  input: string
  promptFeatures: ChatPromptFeatureId[]
}

interface UsePlanModePreflightOptions {
  enabled?: boolean
  locale: AppLocale
  scopeKey?: LooseOptional<string>
}

interface PendingPlanModePreflight {
  cardId: string
  scopeKey: string
  resolve: (enablePlanMode: boolean) => void
}

interface ScopedPlanModePreflightCard {
  scopeKey: string
  card: UserActionCard
}

interface UsePlanModePreflightResult {
  planModePreflightCard: Nullable<UserActionCard>
  isPlanModePreflightPending: boolean
  resolvePlanModePreflightCard: (result: UserActionCardResult) => void
  resolvePromptFeaturesBeforeSend: (
    input: ResolvePromptFeaturesInput
  ) => Promise<ChatPromptFeatureId[]>
}

function uniquePromptFeatures(features: ChatPromptFeatureId[]): ChatPromptFeatureId[] {
  return [...new Set(features)]
}

function buildPlanModePreflightCard(locale: AppLocale): UserActionCard {
  const createdAt = Date.now()
  return {
    id: `plan-mode-preflight-${createdAt}`,
    title: translateMessage(locale, 'chat.planModePreflightTitle'),
    description: translateMessage(locale, 'chat.planModePreflightDescription'),
    tone: 'info',
    icon: 'plan',
    blocking: true,
    timeoutMs: PlanModePreflightTimeoutMs,
    createdAt,
    actions: [
      {
        kind: 'enable_prompt_features',
        label: translateMessage(locale, 'chat.planModePreflightEnable'),
        completedLabel: translateMessage(locale, 'chat.planModePreflightEnabled'),
        completedDescription: translateMessage(locale, 'chat.planModePreflightEnabledDescription'),
        icon: 'confirm',
        promptFeatures: [PlanModeFeatureId],
        disableAfterClick: true,
      },
      {
        kind: 'reject',
        label: translateMessage(locale, 'chat.planModePreflightCancel'),
        icon: 'reject',
        disableAfterClick: false,
      },
    ],
  }
}

export function usePlanModePreflight({
  enabled = true,
  locale,
  scopeKey = 'session',
}: UsePlanModePreflightOptions): UsePlanModePreflightResult {
  const activeScopeKey = scopeKey?.trim() || 'session'
  const pendingRef = useRef<Nullable<PendingPlanModePreflight>>(null)
  const [cardState, setCardState] = useState<Nullable<ScopedPlanModePreflightCard>>(null)
  const planModePreflightCard =
    cardState?.scopeKey === activeScopeKey ? cardState.card : null

  const finishPending = useMemoizedFn((enablePlanMode: boolean): void => {
    const pending = pendingRef.current
    if (!pending) return

    pendingRef.current = null
    setCardState((current) => (current?.scopeKey === pending.scopeKey ? null : current))
    pending.resolve(enablePlanMode)
  })

  const resolvePlanModePreflightCard = useMemoizedFn((result: UserActionCardResult): void => {
    const pending = pendingRef.current
    if (!pending || result.cardId !== pending.cardId) return

    finishPending(result.approved && result.actionKind === 'enable_prompt_features')
  })

  const resolvePromptFeaturesBeforeSend = useMemoizedFn(
    async ({
      input,
      promptFeatures,
    }: ResolvePromptFeaturesInput): Promise<ChatPromptFeatureId[]> => {
      if (
        !enabled ||
        promptFeatures.includes(PlanModeFeatureId) ||
        !detectPlanModePromptHint(input)
      )
        return promptFeatures

      finishPending(false)

      const card = buildPlanModePreflightCard(locale)
      setCardState({ scopeKey: activeScopeKey, card })

      const enablePlanMode = await new Promise<boolean>((resolve) => {
        pendingRef.current = {
          cardId: card.id,
          scopeKey: activeScopeKey,
          resolve,
        }
      })

      return enablePlanMode
        ? uniquePromptFeatures([...promptFeatures, PlanModeFeatureId])
        : promptFeatures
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
    planModePreflightCard,
    isPlanModePreflightPending: !!planModePreflightCard,
    resolvePlanModePreflightCard,
    resolvePromptFeaturesBeforeSend,
  }
}
