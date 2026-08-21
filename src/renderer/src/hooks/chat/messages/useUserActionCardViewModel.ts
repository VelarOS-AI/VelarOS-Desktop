import { useEffect, useMemo, useRef, useState } from 'react'
import {
  isBlank,
  isEmpty,
  isNotNull,
  isUndefined,
  optionalWhenLazy,
  toNullable,
} from '@velaros-ai/core'
import {
  cardHasRejectAction as hasRejectActionEntry,
  shouldDisableAfterCompletion,
  shouldForceDisableConsumedUserActionCard,
  shouldHideConsumedUserActionCard,
  type UserActionCardView,
} from '@velaros-ai/ui/conversation'
import type {
  ContentBlock,
  ConversationCardResolution,
} from '@velaros-ai/ui/conversation/contracts'

import { useTimerScope } from '@hooks/generic'
import {
  buildChatCardResolution,
  recordChatCardResolution,
} from '@utils/chat/chatCardResolutionStore'
import { useI18n } from '@/i18n'

import {
  buildActionEntries,
  buildCardStateKey,
  buildInitialFormValues,
  type FormDraftValue,
  type FormDraftValues,
  type FormErrors,
  getCompletedActionKey,
  getFormFields,
  normalizePromptFeatures,
  PromptFeaturesEnabledEventName,
  resolveAutoCollapseMs,
  resolveEffectiveTimeoutMs,
  resolveUserActionCardTimeout,
  shouldSettleCardTimeout,
  type UserActionEntry,
  type UserActionResolution,
  validateUserActionForm,
} from './userActionCardViewModel.pure'

export type { UserActionResolution }

interface UseUserActionCardViewModelOptions {
  block: Extract<ContentBlock, { type: 'user-action-card' }>
  sessionId: string
  disabled?: boolean
  onActionComplete?: (resolution: UserActionResolution) => void | Promise<void>
  onDismiss?: () => void
}

/** 宿主 hook 的输出即投影层 `UserActionCardView`（单源）；渲染件收 `view` prop 消费此形状。 */
type UseUserActionCardViewModelReturn = UserActionCardView

/**
 * user-action 卡的有状态半壁。
 *
 * ## 「已作答」只有一个权威：block 上的 `resolution`
 * 它随会话存档落盘，本 hook 只读它、并在用户动作时经 `recordChatCardResolution` 写回去。
 * localStorage 三前缀（completed / consumed / timeout）已整体退役——那份既不跟着存档走，也永不回收。
 *
 * ## 20 秒是折叠，不是超时
 * 非阻塞卡到点只 `autoCollapsed = true`（收成一行、留展开入口），按钮照常可点、不落任何盘。
 * 真超时只在调用方显式传 `timeoutMs` 时存在，且**历史卡不结算**：到点时刻早于本次挂载说明
 * 那段时间用户根本不在场（应用关着 / 会话没打开），替他判一个"未处理"再永久禁用是最坏的失败方向。
 */
export function useUserActionCardViewModel({
  block,
  sessionId,
  disabled = false,
  onActionComplete,
  onDismiss,
}: UseUserActionCardViewModelOptions): UseUserActionCardViewModelReturn {
  const { t } = useI18n()
  const timers = useTimerScope('UserActionCard')
  const card = block.card
  const resolution = toNullable(block.resolution)
  const formFields = useMemo(() => getFormFields(card.form), [card.form])
  const actionEntries = useMemo(() => buildActionEntries(sessionId, card), [card, sessionId])
  const cardStateKey = useMemo(
    () =>
      buildCardStateKey({
        sessionId,
        card,
        actionEntries,
        formFields,
      }),
    [actionEntries, card, formFields, sessionId]
  )
  const completedActionKey = getCompletedActionKey(resolution, actionEntries)
  const [pendingActionKey, setPendingActionKey] = useState<Nullable<string>>(null)
  const [inputActionKey, setInputActionKey] = useState<Nullable<string>>(null)
  const [inputValue, setInputValue] = useState('')
  const [formValues, setFormValues] = useState<FormDraftValues>(() =>
    buildInitialFormValues(formFields)
  )
  const [formErrors, setFormErrors] = useState<FormErrors>({})
  const [autoCollapsed, setAutoCollapsed] = useState(false)
  const expandedOnceRef = useRef(false)
  const formFieldsRef = useRef(formFields)
  const pendingActionKeyRef = useRef<Nullable<string>>(pendingActionKey)
  const timeoutRemainingMsRef = useRef<Nullable<number>>(null)
  const timeoutStartedAtRef = useRef<Nullable<number>>(null)
  // 本次挂载时刻：历史卡（到点早于它）不结算的判据。
  const mountedAtRef = useRef(Date.now())
  const settled = !!resolution
  const settledRef = useRef(settled)
  settledRef.current = settled

  formFieldsRef.current = formFields

  const effectiveTimeoutMs = resolveEffectiveTimeoutMs(card)
  const autoCollapseMs = resolveAutoCollapseMs(card)
  const [timeoutPaused, setTimeoutPaused] = useState(false)

  useEffect(() => {
    pendingActionKeyRef.current = null
    setPendingActionKey(null)
    setInputActionKey(null)
    setInputValue('')
    setFormValues(buildInitialFormValues(formFieldsRef.current))
    setFormErrors({})
    setTimeoutPaused(false)
    setAutoCollapsed(false)
    expandedOnceRef.current = false
  }, [cardStateKey])

  useEffect(() => {
    pendingActionKeyRef.current = pendingActionKey
  }, [pendingActionKey])

  useEffect(() => {
    // 以 card.createdAt 为锚点计算剩余时间，重新进入/重挂载时不从头重新计时。
    const anchoredRemainingMs =
      effectiveTimeoutMs && card.createdAt
        ? Math.max(0, card.createdAt + effectiveTimeoutMs - Date.now())
        : effectiveTimeoutMs
    timeoutRemainingMsRef.current = toNullable(anchoredRemainingMs)
    timeoutStartedAtRef.current = null
    setTimeoutPaused(false)
  }, [card.id, card.createdAt, effectiveTimeoutMs])

  // 自动折叠：纯展示防堆积。到点只收起卡片；用户展开过就不再折叠（他已表态要看它）——
  // 这个"展开过"记在 ref 而不是读 `autoCollapsed` 状态，否则展开会重新起一个折叠定时器。
  useEffect(() => {
    if (!autoCollapseMs || settled || expandedOnceRef.current) return undefined

    const anchoredRemainingMs = card.createdAt
      ? Math.max(0, card.createdAt + autoCollapseMs - Date.now())
      : autoCollapseMs
    const timer = timers.after(anchoredRemainingMs, () => {
      if (settledRef.current || pendingActionKeyRef.current || expandedOnceRef.current) return
      setAutoCollapsed(true)
    })

    return () => {
      timer.cancel()
    }
  }, [autoCollapseMs, card.createdAt, card.id, settled, timers])

  useEffect(() => {
    if (!effectiveTimeoutMs || effectiveTimeoutMs <= 0 || timeoutPaused || settled) return undefined
    // 历史卡 fail-open：到点时刻早于本次挂载 = 那段时间用户不在场，不替他判"未处理"。
    if (
      !shouldSettleCardTimeout({
        createdAt: card.createdAt,
        timeoutMs: effectiveTimeoutMs,
        mountedAt: mountedAtRef.current,
      })
    )
      return undefined

    const remainingMs = Math.max(0, timeoutRemainingMsRef.current ?? effectiveTimeoutMs)

    timeoutStartedAtRef.current = window.performance.now()
    const timer = timers.after(remainingMs, () => {
      if (settledRef.current || pendingActionKeyRef.current) return
      timeoutRemainingMsRef.current = 0
      settledRef.current = true
      recordChatCardResolution({
        sessionId,
        target: { kind: 'user-action-card', cardId: card.id },
        resolution: buildChatCardResolution({
          actionKind: 'timeout',
          approved: false,
          message: t('chat.userActionCardTimedOut'),
          timedOut: true,
        }),
      })
      resolveUserActionCardTimeout({ onActionComplete, onDismiss })
    })

    return () => {
      timer.cancel()
      const startedAt = timeoutStartedAtRef.current
      if (!settledRef.current && isNotNull(startedAt)) {
        const elapsedMs = window.performance.now() - startedAt
        timeoutRemainingMsRef.current = Math.max(0, remainingMs - elapsedMs)
      }
      timeoutStartedAtRef.current = null
    }
    // sessionId 必须在依赖表里：超时结算写的是「会话 + 卡」的落盘目标，
    // 闭包一旦停在上一个会话就会把结算记到别人头上（与 1f50cec7b 同类）。
  }, [
    card.createdAt,
    card.id,
    effectiveTimeoutMs,
    onActionComplete,
    onDismiss,
    sessionId,
    settled,
    t,
    timeoutPaused,
    timers,
  ])

  const isConsumed = settled
  const isTimedOut = !!resolution?.timedOut
  const interactionDisabled =
    disabled || shouldForceDisableConsumedUserActionCard(isConsumed, isTimedOut)
  const isHidden = shouldHideConsumedUserActionCard(isConsumed, isTimedOut)

  const activeInputEntry = toNullable(actionEntries.find((entry) => entry.key === inputActionKey))
  const completedEntry = toNullable(actionEntries.find((entry) => entry.key === completedActionKey))
  const shouldShowCardActions = !activeInputEntry && !isEmpty(actionEntries)
  const shouldShowSkipButton = !hasRejectActionEntry(actionEntries) && !settled

  const settleCard = (resolved: UserActionResolution): void => {
    recordChatCardResolution({
      sessionId,
      target: { kind: 'user-action-card', cardId: card.id },
      resolution: buildChatCardResolution(
        resolved as Omit<ConversationCardResolution, 'settledAt'>
      ),
    })
  }

  const finishAction = (resolved: UserActionResolution): void => {
    setInputActionKey(null)
    setInputValue('')
    setFormErrors({})
    settledRef.current = true
    settleCard(resolved)

    void Promise.resolve(onActionComplete?.(resolved)).finally(() => {
      pendingActionKeyRef.current = null
      setPendingActionKey(null)
    })
  }

  const submitAction = (entry: UserActionEntry, message?: string): void => {
    const { action } = entry
    if (interactionDisabled || settledRef.current || pendingActionKeyRef.current) return

    const completedAndDisabled =
      completedActionKey === entry.key && shouldDisableAfterCompletion(card, action)
    if (completedAndDisabled) return

    if (action.kind === 'submit_form') {
      if (!card.form) return

      const validation = validateUserActionForm(formFields, formValues, t)
      setFormErrors(validation.errors)
      if (!isEmpty(Object.keys(validation.errors))) return

      pendingActionKeyRef.current = entry.key
      setPendingActionKey(entry.key)
      finishAction({
        actionKind: action.kind,
        approved: true,
        values: validation.values,
      })
      return
    }

    const inputConfig = optionalWhenLazy(
      action.kind === 'submit_input' || action.kind === 'reject',
      () => (action as Extract<typeof action, { kind: 'submit_input' | 'reject' }>).input
    )
    if (inputConfig && isUndefined(message)) {
      setInputActionKey(entry.key)
      setInputValue('')
      return
    }

    pendingActionKeyRef.current = entry.key
    setPendingActionKey(entry.key)

    if (action.kind === 'enable_prompt_features') {
      const promptFeatures = normalizePromptFeatures(action.promptFeatures)
      if (isEmpty(promptFeatures)) {
        pendingActionKeyRef.current = null
        setPendingActionKey(null)
        return
      }

      window.dispatchEvent(
        new CustomEvent(PromptFeaturesEnabledEventName, {
          detail: {
            sessionId,
            promptFeatures,
            settle: ({ ok }: { ok: boolean }) => {
              if (!ok) {
                pendingActionKeyRef.current = null
                setPendingActionKey(null)
                return
              }
              finishAction({
                actionKind: action.kind,
                approved: true,
              })
            },
          },
        })
      )
      return
    }

    finishAction({
      actionKind: action.kind,
      approved: action.kind !== 'reject',
      message: message?.trim() || undefined,
    })
  }

  const isInputSubmitDisabled = (entry: UserActionEntry): boolean => {
    const { action } = entry
    if (action.kind !== 'submit_input' && action.kind !== 'reject') return false
    if (!action.input?.required) return false
    return isBlank(inputValue.trim())
  }

  const skipCard = (): void => {
    if (interactionDisabled || settledRef.current || pendingActionKeyRef.current) return

    setInputActionKey(null)
    setInputValue('')
    setFormErrors({})
    settledRef.current = true
    settleCard({ actionKind: 'skip', approved: false })

    void Promise.resolve(
      onActionComplete?.({
        actionKind: 'skip',
        approved: false,
      })
    ).finally(() => {
      pendingActionKeyRef.current = null
      setPendingActionKey(null)
    })
  }

  const cancelInput = (): void => {
    setInputActionKey(null)
    setInputValue('')
  }

  const expandCard = (): void => {
    expandedOnceRef.current = true
    setAutoCollapsed(false)
  }

  const handleFormFieldChange = (fieldId: string, value: FormDraftValue): void => {
    setFormValues((current) => ({
      ...current,
      [fieldId]: value,
    }))
    setFormErrors((current) => {
      if (!current[fieldId]) return current
      const next = { ...current }
      delete next[fieldId]
      return next
    })
  }

  const isActionButtonDisabled = (entry: UserActionEntry): boolean => {
    const { action } = entry
    const isCompleted = completedActionKey === entry.key

    return (
      disabled ||
      interactionDisabled ||
      settled ||
      !!pendingActionKey ||
      (action.kind === 'enable_prompt_features' &&
        isEmpty(normalizePromptFeatures(action.promptFeatures))) ||
      (isCompleted && shouldDisableAfterCompletion(card, action))
    )
  }

  const isFormDisabled =
    interactionDisabled || disabled || settled || !!pendingActionKey || !!completedActionKey
  const isInputPanelDisabled = interactionDisabled || settled || !!pendingActionKey

  return {
    card,
    isHidden,
    isConsumed,
    isTimedOut,
    interactionDisabled,
    formFields,
    actionEntries,
    completedActionKey,
    pendingActionKey,
    settled,
    formValues,
    formErrors,
    inputValue,
    timeoutPaused,
    effectiveTimeoutMs,
    autoCollapsed: autoCollapsed && !settled,
    activeInputEntry,
    completedEntry,
    shouldShowCardActions,
    shouldShowSkipButton,
    setInputValue,
    setTimeoutPaused,
    expandCard,
    handleFormFieldChange,
    submitAction,
    skipCard,
    cancelInput,
    isInputSubmitDisabled,
    isActionButtonDisabled,
    isFormDisabled,
    isInputPanelDisabled,
  }
}
