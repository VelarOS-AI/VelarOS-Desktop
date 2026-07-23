import { useEffect, useMemo, useRef, useState } from 'react'

import { isBlank,isEmpty, isNotNull, isUndefined, optionalWhenLazy, toNullable } from '@velaros/core'
import type { ContentBlock } from '@velaros/core/types'

import { useTimerScope } from '@hooks/generic'
import {
  cardHasRejectAction as hasRejectActionEntry,
  isUserActionCardConsumed,
  isUserActionCardTimedOut,
  markActionCompleted,
  markUserActionCardConsumed,
  markUserActionCardTimedOut,
  shouldDisableAfterCompletion,
  shouldForceDisableConsumedUserActionCard,
  shouldHideConsumedUserActionCard,
} from '@utils/chat/userActionCard.utils'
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
  resolveEffectiveTimeoutMs,
  resolveUserActionCardTimeout,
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

export interface UseUserActionCardViewModelReturn {
  card: Extract<ContentBlock, { type: 'user-action-card' }>['card']
  isHidden: boolean
  isConsumed: boolean
  isTimedOut: boolean
  interactionDisabled: boolean
  formFields: ReturnType<typeof getFormFields>
  actionEntries: UserActionEntry[]
  completedActionKey: Nullable<string>
  pendingActionKey: Nullable<string>
  settled: boolean
  formValues: FormDraftValues
  formErrors: FormErrors
  inputValue: string
  timeoutPaused: boolean
  effectiveTimeoutMs: Nullable<number>
  activeInputEntry: Nullable<UserActionEntry>
  completedEntry: Nullable<UserActionEntry>
  shouldShowCardActions: boolean
  shouldShowSkipButton: boolean
  setInputValue: (value: string) => void
  setTimeoutPaused: (paused: boolean) => void
  handleFormFieldChange: (fieldId: string, value: FormDraftValue) => void
  submitAction: (entry: UserActionEntry, message?: string) => void
  skipCard: () => void
  cancelInput: () => void
  isInputSubmitDisabled: (entry: UserActionEntry) => boolean
  isActionButtonDisabled: (entry: UserActionEntry) => boolean
  isFormDisabled: boolean
  isInputPanelDisabled: boolean
}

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
  const formFields = useMemo(() => getFormFields(card.form), [card.form])
  const actionEntries = useMemo(
    () => buildActionEntries(sessionId, card),
    [card, sessionId]
  )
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
  const [completedActionKey, setCompletedActionKey] = useState<Nullable<string>>(() =>
    getCompletedActionKey(card, actionEntries)
  )
  const [pendingActionKey, setPendingActionKey] = useState<Nullable<string>>(null)
  const [inputActionKey, setInputActionKey] = useState<Nullable<string>>(null)
  const [inputValue, setInputValue] = useState('')
  const [formValues, setFormValues] = useState<FormDraftValues>(() =>
    buildInitialFormValues(formFields)
  )
  const [formErrors, setFormErrors] = useState<FormErrors>({})
  const [settled, setSettled] = useState(false)
  const cardRef = useRef(card)
  const actionEntriesRef = useRef(actionEntries)
  const formFieldsRef = useRef(formFields)
  const sessionIdRef = useRef(sessionId)
  const completedActionKeyRef = useRef(completedActionKey)
  const pendingActionKeyRef = useRef<Nullable<string>>(pendingActionKey)
  const timeoutRemainingMsRef = useRef<Nullable<number>>(null)
  const timeoutStartedAtRef = useRef<Nullable<number>>(null)
  const settledRef = useRef(false)

  cardRef.current = card
  actionEntriesRef.current = actionEntries
  formFieldsRef.current = formFields
  sessionIdRef.current = sessionId

  const effectiveTimeoutMs = resolveEffectiveTimeoutMs(card)
  const [timeoutPaused, setTimeoutPaused] = useState(false)

  useEffect(() => {
    const nextCompletedActionKey = getCompletedActionKey(cardRef.current, actionEntriesRef.current)
    completedActionKeyRef.current = nextCompletedActionKey
    pendingActionKeyRef.current = null
    setCompletedActionKey(nextCompletedActionKey)
    setPendingActionKey(null)
    setInputActionKey(null)
    setInputValue('')
    setFormValues(buildInitialFormValues(formFieldsRef.current))
    setFormErrors({})
    setTimeoutPaused(false)
    const hasSettledAction =
      !!nextCompletedActionKey ||
      isUserActionCardTimedOut(sessionIdRef.current, cardRef.current.id)
    settledRef.current = hasSettledAction
    setSettled(hasSettledAction)
  }, [cardStateKey])

  useEffect(() => {
    completedActionKeyRef.current = completedActionKey
  }, [completedActionKey])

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

  useEffect(() => {
    if (!effectiveTimeoutMs || effectiveTimeoutMs <= 0 || timeoutPaused || settledRef.current) return undefined

    // 重新进入时若已过期（remaining 为 0），也要立即结算，而不是不再触发。
    const remainingMs = Math.max(0, timeoutRemainingMsRef.current ?? effectiveTimeoutMs)

    timeoutStartedAtRef.current = window.performance.now()
    const timer = timers.after(remainingMs, () => {
      if (settledRef.current || pendingActionKeyRef.current) return
      timeoutRemainingMsRef.current = 0
      settledRef.current = true
      setSettled(true)
      markUserActionCardTimedOut(sessionId, card.id)
      markUserActionCardConsumed(sessionId, card.id)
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
  }, [card.id, effectiveTimeoutMs, timeoutPaused, onActionComplete, onDismiss, timers])

  const isConsumed = isUserActionCardConsumed(sessionId, card)
  const isTimedOut = isUserActionCardTimedOut(sessionId, card.id)
  const interactionDisabled =
    disabled || shouldForceDisableConsumedUserActionCard(isConsumed, isTimedOut)
  const isHidden = shouldHideConsumedUserActionCard(isConsumed, isTimedOut)

  const activeInputEntry = toNullable(actionEntries.find((entry) => entry.key === inputActionKey))
  const completedEntry = toNullable(actionEntries.find((entry) => entry.key === completedActionKey))
  const shouldShowCardActions = !activeInputEntry && !isEmpty(actionEntries)
  const shouldShowSkipButton = !hasRejectActionEntry(actionEntries) && !settled

  const finishAction = (entry: UserActionEntry, resolution: UserActionResolution): void => {
    if (shouldDisableAfterCompletion(card, entry.action)) {
      markActionCompleted(entry.key)
    }
    completedActionKeyRef.current = entry.key
    setCompletedActionKey(entry.key)
    setInputActionKey(null)
    setInputValue('')
    setFormErrors({})
    settledRef.current = true
    setSettled(true)
    markUserActionCardConsumed(sessionId, card.id)

    void Promise.resolve(onActionComplete?.(resolution)).finally(() => {
      pendingActionKeyRef.current = null
      setPendingActionKey(null)
    })
  }

  const submitAction = (entry: UserActionEntry, message?: string): void => {
    const { action } = entry
    if (interactionDisabled || settledRef.current || pendingActionKeyRef.current) return

    const completedAndDisabled =
      completedActionKeyRef.current === entry.key && shouldDisableAfterCompletion(card, action)
    if (completedAndDisabled) return

    if (action.kind === 'submit_form') {
      if (!card.form) return

      const validation = validateUserActionForm(formFields, formValues, t)
      setFormErrors(validation.errors)
      if (!isEmpty(Object.keys(validation.errors))) return

      pendingActionKeyRef.current = entry.key
      setPendingActionKey(entry.key)
      finishAction(entry, {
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
              finishAction(entry, {
                actionKind: action.kind,
                approved: true,
              })
            },
          },
        })
      )
      return
    }

    finishAction(entry, {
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
    setSettled(true)
    markUserActionCardConsumed(sessionId, card.id)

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
    activeInputEntry,
    completedEntry,
    shouldShowCardActions,
    shouldShowSkipButton,
    setInputValue,
    setTimeoutPaused,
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
