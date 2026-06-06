import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  InfoIcon,
  PaperPlaneTiltIcon,
  PencilSimpleLineIcon,
  PuzzlePieceIcon,
  WarningCircleIcon,
  WrenchIcon,
  XCircleIcon,
  XIcon,
} from '@phosphor-icons/react'

import {
  Button,
  Checkbox,
  Input,
  Label,
  Radio,
  RadioGroup,
  Select,
  Textarea,
} from '@velaros/ui-foundation'
import { ActionCard, ActionCardIconButton } from '@velaros/ui-velar'

import { normalizePromptFeatures as normalizeKnownPromptFeatures } from '@shared/constants/promptFeatures'
import type {
  ChatPromptFeatureId,
  ContentBlock,
  UserActionCardAction,
  UserActionCardActionIcon,
  UserActionCardIcon,
  UserActionCardTextInput,
  UserActionCardTone,
  UserActionForm,
  UserActionFormField,
  UserActionFormFieldType,
  UserActionFormValue,
} from '@shared/types'
import { useTimerScope } from '@hooks/generic'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import {
  shouldForceDisableConsumedUserActionCard,
  shouldHideConsumedUserActionCard,
} from './userActionCardConsumedDisplay.pure'
import {
  buildActionCompletionKey,
  isActionCompleted,
  isUserActionCardConsumed,
  markActionCompleted,
  markUserActionCardConsumed,
  shouldDisableAfterCompletion,
} from './userActionCardConsumption.pure'
import {
  resolveUserActionCardVisualIcon,
  type UserActionCardVisualIcon,
  userActionCardVisualIconClassName,
} from './userActionCardIcon.pure'
import { cardHasRejectAction as hasRejectActionEntry } from './userActionCardSkip.pure'

import styles from '@/styles/components/chat/conversation/tools/UserActionCard.module.css'

const cx = StyleUtils.bindCx(styles)

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
const DefaultNonBlockingCardTimeoutMs = 20_000

type ActionCardTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'
type UserActionResolution = {
  actionKind: UserActionCardAction['kind'] | 'timeout' | 'skip'
  approved: boolean
  message?: string
  values?: Record<string, UserActionFormValue>
  timedOut?: boolean
}

interface UserActionCardTimeoutHandlers {
  onActionComplete?: (resolution: UserActionResolution) => void | Promise<void>
  onDismiss?: () => void
}

interface UserActionEntry {
  action: UserActionCardAction
  key: string
}

type FormDraftValue = string | boolean | string[]
type FormDraftValues = Record<string, FormDraftValue>
type FormErrors = Record<string, string>
type Translate = ReturnType<typeof useI18n>['t']

const UserActionFormFieldTypes = new Set<UserActionFormFieldType>([
  'text',
  'textarea',
  'number',
  'select',
  'radio',
  'checkbox',
  'checkboxes',
])

export function resolveUserActionCardTimeout({
  onActionComplete,
  onDismiss,
}: UserActionCardTimeoutHandlers): void {
  void onActionComplete?.({
    actionKind: 'timeout',
    approved: false,
    message: '用户动作卡片超时未处理。',
    timedOut: true,
  })
  onDismiss?.()
}

function getFormFields(form: LooseOptional<UserActionForm>): UserActionFormField[] {
  const fields = form?.fields
  if (!isArray(fields)) return []

  return fields.filter(
    (field): field is UserActionFormField =>
      isRecord(field) &&
      isString(field.id) &&
      isString(field.label) &&
      UserActionFormFieldTypes.has(field.type as UserActionFormFieldType)
  )
}

function stringifyDefaultValue(value: LooseOptional<UserActionFormValue>): string {
  if (isString(value) || isNumber(value)) return String(value)

  return ''
}

function booleanDefaultValue(value: LooseOptional<UserActionFormValue>): boolean {
  return isBoolean(value) ? value : false
}

function arrayDefaultValue(value: LooseOptional<UserActionFormValue>): string[] {
  return isArray(value) ? value : []
}

function buildInitialFormValues(fields: readonly UserActionFormField[]): FormDraftValues {
  if (fields.isEmpty) return {}

  const values: FormDraftValues = {}
  for (const field of fields) {
    switch (field.type) {
      case 'checkbox':
        values[field.id] = booleanDefaultValue(field.defaultValue)
        break
      case 'checkboxes':
        values[field.id] = arrayDefaultValue(field.defaultValue)
        break
      default:
        values[field.id] = stringifyDefaultValue(field.defaultValue)
    }
  }

  return values
}

function normalizeFieldValue(
  field: UserActionFormField,
  value: LooseOptional<FormDraftValue>
): Nullable<UserActionFormValue> {
  switch (field.type) {
    case 'checkbox':
      return isBoolean(value) ? value : false
    case 'checkboxes':
      return isArray(value) ? value : []
  }
  if (field.type === 'number') {
    const text = trimmedStringOrEmpty(value)
    if (text.isBlank) return ''
    const parsed = +text
    return Number.isFinite(parsed) ? parsed : null
  }

  return trimmedStringOrEmpty(value)
}

function validateUserActionForm(
  fields: readonly UserActionFormField[],
  draft: FormDraftValues,
  t: Translate
): { errors: FormErrors; values: Record<string, UserActionFormValue> } {
  const errors: FormErrors = {}
  const values: Record<string, UserActionFormValue> = {}

  for (const field of fields) {
    const draftValue = draft[field.id]
    const normalized = normalizeFieldValue(field, draftValue)
    const isEmpty =
      isNull(normalized) ||
      (isString(normalized) && normalized.isBlank) ||
      (isArray(normalized) && normalized.isEmpty) ||
      (field.type === 'checkbox' && field.required && !normalized)

    if (field.required && isEmpty) {
      errors[field.id] = t('userActionForm.requiredError')
      continue
    }
    if (field.type === 'number') {
      const raw = trimmedStringOrEmpty(draftValue)
      if (!raw.isBlank && isNull(normalized)) {
        errors[field.id] = t('userActionForm.invalidNumber')
        continue
      }
      if (isNumber(normalized)) {
        if (isNumber(field.min) && normalized < field.min) {
          errors[field.id] = t('userActionForm.minNumber', { min: field.min })
          continue
        }
        if (isNumber(field.max) && normalized > field.max) {
          errors[field.id] = t('userActionForm.maxNumber', { max: field.max })
          continue
        }
      }
    }
    if (
      (field.type === 'text' || field.type === 'textarea') &&
      isNumber(field.maxLength) &&
      isString(normalized) &&
      normalized.length > field.maxLength
    ) {
      errors[field.id] = t('userActionForm.maxLength', { max: field.maxLength })
      continue
    }

    if (isPresent(normalized)) {
      values[field.id] = normalized
    }
  }

  return { errors, values }
}

function normalizePromptFeatures(features: readonly string[]): ChatPromptFeatureId[] {
  return normalizeKnownPromptFeatures(features as readonly ChatPromptFeatureId[])
}

function renderCardIcon(icon: UserActionCardVisualIcon): ReactElement {
  switch (icon) {
    case 'success':
      return <CheckCircleIcon size={17} weight="fill" />
    case 'danger':
      return <XCircleIcon size={17} weight="fill" />
    case 'warning':
      return <WarningCircleIcon size={17} weight="fill" />
    case 'plugin':
      return <PuzzlePieceIcon size={17} weight="fill" />
    case 'tool':
      return <WrenchIcon size={17} weight="duotone" />
    case 'workspace':
      return <FolderOpenIcon size={17} weight="duotone" />
    case 'memory':
      return <DatabaseIcon size={17} weight="duotone" />
    case 'input':
      return <PencilSimpleLineIcon size={17} weight="fill" />
    case 'info':
    default:
      return <InfoIcon size={17} weight="fill" />
  }
}

function getDefaultActionIcon(action: UserActionCardAction): UserActionCardActionIcon {
  switch (action.kind) {
    case 'enable_prompt_features':
      return 'plugin'
    case 'reject':
      return 'reject'
    case 'submit_input':
      return 'input'
    case 'submit_form':
      return 'send'
    case 'acknowledge':
    default:
      return 'confirm'
  }
}

function renderActionIcon(action: UserActionCardAction, completed: boolean): ReactElement {
  if (completed) return <CheckIcon size={15} weight="bold" />

  const icon = action.icon ?? getDefaultActionIcon(action)

  switch (icon) {
    case 'plugin':
      return <PuzzlePieceIcon size={15} weight="bold" />
    case 'reject':
      return <XIcon size={15} weight="bold" />
    case 'tool':
      return <WrenchIcon size={15} weight="bold" />
    case 'workspace':
      return <FolderOpenIcon size={15} weight="bold" />
    case 'memory':
      return <DatabaseIcon size={15} weight="bold" />
    case 'open':
      return <ArrowSquareOutIcon size={15} weight="bold" />
    case 'send':
      return <PaperPlaneTiltIcon size={15} weight="bold" />
    case 'input':
      return <PencilSimpleLineIcon size={15} weight="bold" />
    case 'confirm':
    default:
      return <CheckIcon size={15} weight="bold" />
  }
}

function shouldRenderTextAction(action: UserActionCardAction): boolean {
  return action.kind === 'acknowledge' || action.kind === 'reject'
}

function getTextActionLabel(action: UserActionCardAction, t: Translate): string {
  if (action.label.trim()) return action.label

  switch (action.kind) {
    case 'acknowledge':
      return t('common.approve')
    case 'reject':
      return t('common.reject')
    default:
      return action.label
  }
}

function normalizeTone(tone: UserActionCardTone): ActionCardTone {
  return tone === 'danger' ? 'error' : tone
}

function selectCardTone(card: {
  icon: UserActionCardIcon
  tone: UserActionCardTone
}): ActionCardTone {
  return card.icon === 'plugin' ? 'warning' : normalizeTone(card.tone)
}

function optionalBoolean(value: unknown): boolean | undefined {
  return optionalWhen(isBoolean, value)
}

function normalizeActionIcon(value: unknown): UserActionCardActionIcon | undefined {
  const icons = new Set<UserActionCardActionIcon>([
    'confirm',
    'plugin',
    'open',
    'send',
    'reject',
    'input',
    'tool',
    'workspace',
    'memory',
  ])

  return optionalWhenLazy((isString(value) && icons.has(value as UserActionCardActionIcon)), () => (value as UserActionCardActionIcon))
}

function normalizeTextInput(value: unknown): UserActionCardTextInput | undefined {
  if (!isRecord(value)) return undefined

  return {
    placeholder: optionalWhen(isNonBlankString, value.placeholder),
    required: optionalBoolean(value.required),
    maxLength: toOptional(numberOrNull(value.maxLength)),
  }
}

function normalizeUserActionCardAction(value: unknown): Nullable<UserActionCardAction> {
  if (!isRecord(value)) return null

  const label = optionalWhen(isNonBlankString, value.label)
  if (!label) return null

  const base = {
    label,
    completedLabel: optionalWhen(isNonBlankString, value.completedLabel),
    icon: normalizeActionIcon(value.icon),
    completedDescription: optionalWhen(isNonBlankString, value.completedDescription),
    disableAfterClick: optionalBoolean(value.disableAfterClick),
  }

  switch (value.kind) {
    case 'enable_prompt_features':
      return {
        ...base,
        kind: 'enable_prompt_features',
        promptFeatures: isArray(value.promptFeatures)
          ? value.promptFeatures.filter((feature): feature is string => isString(feature))
          : [],
      }
    case 'acknowledge':
      return { ...base, kind: 'acknowledge' }
    case 'reject':
      return { ...base, kind: 'reject', input: normalizeTextInput(value.input) }
    case 'submit_input':
      return { ...base, kind: 'submit_input', input: normalizeTextInput(value.input) ?? {} }
    case 'submit_form':
      return { ...base, kind: 'submit_form' }
    default:
      return null
  }
}

function getCardActions(
  card: Extract<ContentBlock, { type: 'user-action-card' }>['card']
): UserActionCardAction[] {
  const rawCard = card as typeof card & {
    actions?: unknown
  }
  const rawActions = isArray(rawCard.actions) ? rawCard.actions : []
  const actions: UserActionCardAction[] = []

  for (const action of rawActions) {
    const normalizedAction = normalizeUserActionCardAction(action)
    if (normalizedAction) {
      actions.push(normalizedAction)
    }
  }

  return actions
}

function getCompletedActionKey(
  card: Pick<Extract<ContentBlock, { type: 'user-action-card' }>['card'], 'blocking'>,
  entries: readonly UserActionEntry[]
): Nullable<string> {
  for (const entry of entries) {
    if (shouldDisableAfterCompletion(card, entry.action) && isActionCompleted(entry.key)) return entry.key
  }

  return null
}

function buildTextInputSignature(input: LooseOptional<UserActionCardTextInput>): unknown {
  if (!input) return null

  return {
    placeholder: input.placeholder ?? null,
    required: !!input.required,
    maxLength: input.maxLength ?? null,
  }
}

function buildActionSignature(action: UserActionCardAction): unknown {
  const base = {
    kind: action.kind,
    label: action.label,
    completedLabel: action.completedLabel ?? null,
    icon: action.icon ?? null,
    completedDescription: action.completedDescription ?? null,
    disableAfterClick: !!action.disableAfterClick,
  }

  switch (action.kind) {
    case 'enable_prompt_features':
      return {
        ...base,
        promptFeatures: action.promptFeatures,
      }
    case 'reject':
    case 'submit_input':
      return {
        ...base,
        input: buildTextInputSignature(action.input),
      }
    default:
      return base
  }
}

function buildFormFieldSignature(field: UserActionFormField): unknown {
  return {
    id: field.id,
    type: field.type,
    label: field.label,
    required: !!field.required,
    placeholder: field.placeholder ?? null,
    help: field.help ?? null,
    options: field.options ?? [],
    min: field.min ?? null,
    max: field.max ?? null,
    step: field.step ?? null,
    maxLength: field.maxLength ?? null,
    defaultValue: field.defaultValue ?? null,
  }
}

function buildCardStateKey({
  sessionId,
  card,
  actionEntries,
  formFields,
}: {
  sessionId: string
  card: Extract<ContentBlock, { type: 'user-action-card' }>['card']
  actionEntries: readonly UserActionEntry[]
  formFields: readonly UserActionFormField[]
}): string {
  return JSON.stringify({
    sessionId,
    id: card.id,
    blocking: card.blocking,
    actions: actionEntries.map((entry) => buildActionSignature(entry.action)),
    form: card.form
      ? {
          layout: card.form.layout ?? null,
          fields: formFields.map(buildFormFieldSignature),
        }
      : null,
  })
}

function fieldHtmlId(cardId: string, fieldId: string): string {
  return `user-action-form-${cardId}-${fieldId}`
}

function UserActionFormFields({
  cardId,
  form,
  fields,
  values,
  errors,
  disabled,
  onChange,
}: {
  cardId: string
  form: UserActionForm
  fields: readonly UserActionFormField[]
  values: FormDraftValues
  errors: FormErrors
  disabled: boolean
  onChange: (fieldId: string, value: FormDraftValue) => void
}): ReactElement {
  const { t } = useI18n()

  return (
    <div className={form.layout === 'grid' ? styles.formGrid : styles.formStack}>
      {fields.map((field) => {
        const id = fieldHtmlId(cardId, field.id)
        const error = errors[field.id]
        const value = values[field.id]
        const label = (
          <div className={styles.formLabelRow}>
            <Label className={styles.formLabel} htmlFor={id}>
              {field.label}
            </Label>
            {field.required ? (
              <span className={styles.formRequired}>{t('userActionForm.required')}</span>
            ) : null}
          </div>
        )
        const help = error ? (
          <div className={styles.formError}>{error}</div>
        ) : field.help ? (
          <div className={styles.formHelp}>{field.help}</div>
        ) : null

        switch (field.type) {
          case 'textarea':
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <Textarea
                  id={id}
                  size="sm"
                  className={styles.formTextarea}
                  disabled={disabled}
                  value={isString(value) ? value : ''}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  aria-invalid={!!error}
                  onChange={(event) => onChange(field.id, event.currentTarget.value)}
                />
                {help}
              </div>
            )
          case 'select':
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <Select
                  id={id}
                  size="sm"
                  disabled={disabled}
                  value={optionalWhen(isNonBlankString, value)}
                  placeholder={field.placeholder ?? t('userActionForm.selectPlaceholder')}
                  options={field.options ?? []}
                  onChange={(next) => onChange(field.id, next)}
                />
                {help}
              </div>
            )
          case 'radio':
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <RadioGroup
                  className={styles.formOptionGroup}
                  value={isString(value) ? value : ''}
                  disabled={disabled}
                  onValueChange={(next) => onChange(field.id, next)}
                >
                  {(field.options ?? []).map((option) => (
                    <div key={option.value} className={styles.formOptionRow}>
                      <Radio size="sm" value={option.value} />
                      <span className={styles.formOptionText}>
                        <span className={styles.formOptionLabel}>{option.label}</span>
                        {option.description ? (
                          <span className={styles.formOptionDescription}>{option.description}</span>
                        ) : null}
                      </span>
                    </div>
                  ))}
                </RadioGroup>
                {help}
              </div>
            )
          case 'checkbox':
            return (
              <div key={field.id} className={styles.formField}>
                <div className={styles.formCheckboxRow}>
                  <Checkbox
                    id={id}
                    size="sm"
                    checked={isBoolean(value) ? value : false}
                    disabled={disabled}
                    onCheckedChange={(next) => onChange(field.id, next)}
                  />
                  <span className={styles.formOptionText}>
                    <span className={styles.formOptionLabel}>{field.label}</span>
                    {field.required ? (
                      <span className={styles.formRequired}>{t('userActionForm.required')}</span>
                    ) : null}
                    {field.help ? (
                      <span className={styles.formOptionDescription}>{field.help}</span>
                    ) : null}
                  </span>
                </div>
                {error ? <div className={styles.formError}>{error}</div> : null}
              </div>
            )
          case 'checkboxes': {
            const selectedValues = isArray(value) ? value : []

            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <div className={styles.formOptionGroup}>
                  {(field.options ?? []).map((option) => {
                    const checked = selectedValues.includes(option.value)

                    return (
                      <div key={option.value} className={styles.formOptionRow}>
                        <Checkbox
                          size="sm"
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(next) =>
                            onChange(
                              field.id,
                              next
                                ? [...selectedValues, option.value]
                                : selectedValues.filter((item) => item !== option.value)
                            )
                          }
                        />
                        <span className={styles.formOptionText}>
                          <span className={styles.formOptionLabel}>{option.label}</span>
                          {option.description ? (
                            <span className={styles.formOptionDescription}>{option.description}</span>
                          ) : null}
                        </span>
                      </div>
                    )
                  })}
                </div>
                {help}
              </div>
            )
          }
          default:
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <Input
                  id={id}
                  size="sm"
                  type="text"
                  inputMode={optionalWhenLazy((field.type === 'number'), () => 'decimal')}
                  disabled={disabled}
                  value={isString(value) ? value : ''}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  aria-invalid={!!error}
                  onChange={(event) => onChange(field.id, event.currentTarget.value)}
                />
                {help}
              </div>
            )
        }
      })}
    </div>
  )
}

export function UserActionCard({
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
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const timers = useTimerScope('UserActionCard')
  const card = block.card
  const cardVisualIcon = useMemo(() => resolveUserActionCardVisualIcon(card), [card])
  const cardIconClassName = useMemo(
    () => cx('cardIcon', userActionCardVisualIconClassName(cardVisualIcon)),
    [cardVisualIcon]
  )
  const formFields = useMemo(() => getFormFields(card.form), [card.form])
  const actionEntries = useMemo<UserActionEntry[]>(
    () => {
      const entries: UserActionEntry[] = []
      const actions = getCardActions(card)
      for (let index = 0; index < actions.length; index += 1) {
        const action = actions[index]
        if (!action) continue

        entries.push({
          action,
          key: buildActionCompletionKey(sessionId, card.id, action, index),
        })
      }

      return entries
    },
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
  const completedActionKeyRef = useRef(completedActionKey)
  const pendingActionKeyRef = useRef<Nullable<string>>(pendingActionKey)
  const timeoutRemainingMsRef = useRef<Nullable<number>>(null)
  const timeoutStartedAtRef = useRef<Nullable<number>>(null)
  const settledRef = useRef(false)

  cardRef.current = card
  actionEntriesRef.current = actionEntries
  formFieldsRef.current = formFields

  const activeInputEntry = toNullable(actionEntries.find((entry) => entry.key === inputActionKey))
  const completedEntry = toNullable(actionEntries.find((entry) => entry.key === completedActionKey))
  const shouldShowCardActions = !activeInputEntry && !actionEntries.isEmpty
  const shouldShowSkipButton = !hasRejectActionEntry(actionEntries) && !settled
  const effectiveTimeoutMs =
    card.timeoutMs && card.timeoutMs > 0
      ? card.timeoutMs
      : optionalWhen(!card.blocking, DefaultNonBlockingCardTimeoutMs)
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
    const hasSettledAction = !!nextCompletedActionKey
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
    timeoutRemainingMsRef.current = toNullable(effectiveTimeoutMs)
    timeoutStartedAtRef.current = null
    setTimeoutPaused(false)
  }, [card.id, effectiveTimeoutMs])

  useEffect(() => {
    if (!effectiveTimeoutMs || effectiveTimeoutMs <= 0 || timeoutPaused || settledRef.current) return undefined

    const remainingMs = timeoutRemainingMsRef.current ?? effectiveTimeoutMs
    if (remainingMs <= 0) return undefined

    timeoutStartedAtRef.current = window.performance.now()
    const timer = timers.after(remainingMs, () => {
      if (settledRef.current || pendingActionKeyRef.current) return
      timeoutRemainingMsRef.current = 0
      settledRef.current = true
      setSettled(true)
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
  const interactionDisabled = disabled || shouldForceDisableConsumedUserActionCard(isConsumed)

  if (shouldHideConsumedUserActionCard(isConsumed)) return null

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
      if (!Object.keys(validation.errors).isEmpty) return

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
      if (promptFeatures.isEmpty) {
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
    return inputValue.trim().isBlank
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

  const renderSkipButton = (className: string): Nullable<ReactElement> => {
    if (!shouldShowSkipButton) return null

    return (
      <Button
        size="sm"
        variant="ghost"
        hoverBackground={false}
        className={className}
        disabled={interactionDisabled || settled || !!pendingActionKey}
        onClick={skipCard}
      >
        {t('common.skip')}
      </Button>
    )
  }

  return (
    <div
      className={cx(
        'cardFrame',
        isConsumed && shouldForceDisableConsumedUserActionCard(isConsumed) && styles.cardConsumed
      )}
      onMouseEnter={() => setTimeoutPaused(true)}
      onMouseLeave={() => setTimeoutPaused(false)}
    >
      <ActionCard
        className={cx('card', 'velar-action-card-chromeless')}
        tone={selectCardTone(card)}
        icon={renderCardIcon(cardVisualIcon)}
        iconClassName={cardIconClassName}
        title={card.title}
        description={completedEntry?.action.completedDescription ?? card.description}
        actions={
          shouldShowCardActions ? (
            <>
              {actionEntries.map((entry) => {
                const { action } = entry
                const isCompleted = completedActionKey === entry.key
                const label = shouldRenderTextAction(action)
                  ? getTextActionLabel(action, t)
                  : isCompleted && action.completedLabel
                    ? action.completedLabel
                    : action.label
                const buttonDisabled =
                  disabled ||
                  settled ||
                  !!pendingActionKey ||
                  (action.kind === 'enable_prompt_features' &&
                    normalizePromptFeatures(action.promptFeatures).isEmpty) ||
                  (isCompleted && shouldDisableAfterCompletion(card, action))

                if (shouldRenderTextAction(action)) return (
                    <Button
                      key={entry.key}
                      size="sm"
                      variant={action.kind === 'reject' ? 'destructiveGhost' : 'ghost'}
                      className={styles.actionTextButton}
                      disabled={buttonDisabled}
                      onClick={() => submitAction(entry)}
                    >
                      {label}
                    </Button>
                  )

                return (
                  <ActionCardIconButton
                    key={entry.key}
                    label={label}
                    disabled={buttonDisabled}
                    tone={action.kind === 'reject' ? 'danger' : 'default'}
                    onClick={() => submitAction(entry)}
                  >
                    {renderActionIcon(action, isCompleted)}
                  </ActionCardIconButton>
                )
              })}
              {renderSkipButton(styles.skipTextButton)}
            </>
          ) : null
        }
      >
        {card.form ? (
          <UserActionFormFields
            cardId={card.id}
            form={card.form}
            fields={formFields}
            values={formValues}
            errors={formErrors}
            disabled={disabled || settled || !!pendingActionKey || !!completedActionKey}
            onChange={(fieldId, value) => {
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
            }}
          />
        ) : null}
        {activeInputEntry ? (
          <div className={styles.inputPanel}>
            <Input
              size="sm"
              className={styles.inputLine}
              disabled={settled || !!pendingActionKey}
              value={inputValue}
              maxLength={
                optionalWhenLazy(
                  activeInputEntry.action.kind === 'submit_input' ||
                    activeInputEntry.action.kind === 'reject',
                  () =>
                    (activeInputEntry.action as Extract<
                      typeof activeInputEntry.action,
                      { kind: 'submit_input' | 'reject' }
                    >).input?.maxLength
                )
              }
              placeholder={
                optionalWhenLazy(
                  activeInputEntry.action.kind === 'submit_input' ||
                    activeInputEntry.action.kind === 'reject',
                  () =>
                    (activeInputEntry.action as Extract<
                      typeof activeInputEntry.action,
                      { kind: 'submit_input' | 'reject' }
                    >).input?.placeholder
                )
              }
              onChange={(event) => setInputValue(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || isInputSubmitDisabled(activeInputEntry)) return
                submitAction(activeInputEntry, inputValue)
              }}
              autoFocus
            />
            <div className={styles.inputActions}>
              {renderSkipButton(styles.skipTextButton)}
              <Button
                size="sm"
                variant="ghost"
                className={styles.inputTextButton}
                disabled={settled || !!pendingActionKey}
                onClick={() => {
                  setInputActionKey(null)
                  setInputValue('')
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                variant={activeInputEntry.action.kind === 'reject' ? 'destructiveGhost' : 'ghost'}
                className={styles.inputTextButton}
                disabled={settled || !!pendingActionKey || isInputSubmitDisabled(activeInputEntry)}
                onClick={() => submitAction(activeInputEntry, inputValue)}
              >
                {getTextActionLabel(activeInputEntry.action, t)}
              </Button>
            </div>
          </div>
        ) : null}
        {effectiveTimeoutMs && effectiveTimeoutMs > 0 ? (
          <div className={styles.timeoutTrack} aria-hidden="true">
            <span
              className={`${styles.timeoutFill} ${timeoutPaused ? styles.timeoutFillPaused : ''}`}
              style={{ animationDuration: `${effectiveTimeoutMs}ms` }}
            />
          </div>
        ) : null}
      </ActionCard>
      {onDismiss ? (
        <button
          type="button"
          className={styles.dismissButton}
          aria-label={t('sessionStickyDock.dismissAria')}
          title={t('sessionStickyDock.dismissAria')}
          onClick={onDismiss}
        >
          <XIcon size={11} weight="bold" />
        </button>
      ) : null}
    </div>
  )
}
