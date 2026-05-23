import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowSquareOutIcon,
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  InfoIcon,
  PaperPlaneTiltIcon,
  PencilSimpleLineIcon,
  PuzzlePieceIcon,
  WarningCircleIcon,
  WrenchIcon,
  XIcon,
} from '@phosphor-icons/react'

import {
  Checkbox,
  Input,
  Label,
  Radio,
  RadioGroup,
  Select,
  Textarea,
} from '@velaros/ui-foundation'
import { ActionCard, ActionCardIconButton } from '@velaros/ui-velar'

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
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/tools/UserActionCard.module.css'

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
const CompletedActionStoragePrefix = 'velaros:user-action-card-completed:'
const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>([
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'browser',
  'widget',
])

type ActionCardTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'
type UserActionResolution = {
  actionKind: UserActionCardAction['kind'] | 'timeout'
  approved: boolean
  message?: string
  values?: Record<string, UserActionFormValue>
  timedOut?: boolean
}

interface UserActionEntry {
  action: UserActionCardAction
  key: string
}

type FormDraftValue = string | boolean | string[]
type FormDraftValues = Record<string, FormDraftValue>
type FormErrors = Record<string, string>
type Translate = ReturnType<typeof useI18n>['t']

const completedActionKeys = new Set<string>()
const UserActionFormFieldTypes = new Set<UserActionFormFieldType>([
  'text',
  'textarea',
  'number',
  'select',
  'radio',
  'checkbox',
  'checkboxes',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function getFormFields(form: LooseOptional<UserActionForm>): UserActionFormField[] {
  const fields = (form as { fields?: unknown } | null | undefined)?.fields
  if (!Array.isArray(fields)) {
    return []
  }

  return fields.filter(
    (field): field is UserActionFormField =>
      isRecord(field) &&
      typeof field.id === 'string' &&
      typeof field.label === 'string' &&
      UserActionFormFieldTypes.has(field.type as UserActionFormFieldType)
  )
}

function stringifyDefaultValue(value: LooseOptional<UserActionFormValue>): string {
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value)
  }

  return ''
}

function booleanDefaultValue(value: LooseOptional<UserActionFormValue>): boolean {
  return typeof value === 'boolean' ? value : false
}

function arrayDefaultValue(value: LooseOptional<UserActionFormValue>): string[] {
  return Array.isArray(value) ? value : []
}

function buildInitialFormValues(form: LooseOptional<UserActionForm>): FormDraftValues {
  if (!form) {
    return {}
  }

  return Object.fromEntries(
    getFormFields(form).map((field) => {
      if (field.type === 'checkbox') {
        return [field.id, booleanDefaultValue(field.defaultValue)]
      }
      if (field.type === 'checkboxes') {
        return [field.id, arrayDefaultValue(field.defaultValue)]
      }

      return [field.id, stringifyDefaultValue(field.defaultValue)]
    })
  )
}

function normalizeFieldValue(
  field: UserActionFormField,
  value: LooseOptional<FormDraftValue>
): Nullable<UserActionFormValue> {
  if (field.type === 'checkbox') {
    return value === true
  }
  if (field.type === 'checkboxes') {
    return Array.isArray(value) ? value : []
  }
  if (field.type === 'number') {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text.isBlank) {
      return ''
    }
    const parsed = Number(text)
    return Number.isFinite(parsed) ? parsed : null
  }

  return typeof value === 'string' ? value.trim() : ''
}

function validateUserActionForm(
  form: UserActionForm,
  draft: FormDraftValues,
  t: Translate
): { errors: FormErrors; values: Record<string, UserActionFormValue> } {
  const errors: FormErrors = {}
  const values: Record<string, UserActionFormValue> = {}

  getFormFields(form).forEach((field) => {
    const draftValue = draft[field.id]
    const normalized = normalizeFieldValue(field, draftValue)
    const isEmpty =
      normalized === null ||
      (typeof normalized === 'string' && normalized.isBlank) ||
      (Array.isArray(normalized) && normalized.isEmpty) ||
      (field.type === 'checkbox' && field.required && normalized !== true)

    if (field.required && isEmpty) {
      errors[field.id] = t('userActionForm.requiredError')
      return
    }
    if (field.type === 'number') {
      const raw = typeof draftValue === 'string' ? draftValue.trim() : ''
      if (!raw.isBlank && normalized === null) {
        errors[field.id] = t('userActionForm.invalidNumber')
        return
      }
      if (typeof normalized === 'number') {
        if (isNumber(field.min) && normalized < field.min) {
          errors[field.id] = t('userActionForm.minNumber', { min: field.min })
          return
        }
        if (isNumber(field.max) && normalized > field.max) {
          errors[field.id] = t('userActionForm.maxNumber', { max: field.max })
          return
        }
      }
    }
    if (
      (field.type === 'text' || field.type === 'textarea') &&
      isNumber(field.maxLength) &&
      typeof normalized === 'string' &&
      normalized.length > field.maxLength
    ) {
      errors[field.id] = t('userActionForm.maxLength', { max: field.maxLength })
      return
    }

    if (normalized !== null) {
      values[field.id] = normalized
    }
  })

  return { errors, values }
}

function normalizePromptFeatures(features: readonly string[]): ChatPromptFeatureId[] {
  return features.filter((feature): feature is ChatPromptFeatureId =>
    PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
  )
}

function renderCardIcon(icon: UserActionCardIcon): ReactElement {
  switch (icon) {
    case 'warning':
      return <WarningCircleIcon size={17} weight="bold" />
    case 'plugin':
      return (
        <span style={{ color: 'var(--status-amber)' }}>
          <PuzzlePieceIcon size={17} weight="bold" />
        </span>
      )
    case 'tool':
      return <WrenchIcon size={17} weight="duotone" />
    case 'workspace':
      return <FolderOpenIcon size={17} weight="duotone" />
    case 'memory':
      return <DatabaseIcon size={17} weight="duotone" />
    case 'info':
    default:
      return <InfoIcon size={17} weight="bold" />
  }
}

function getDefaultActionIcon(action: UserActionCardAction): UserActionCardActionIcon {
  switch (action.kind) {
    case 'enable_prompt_features':
      return 'plugin'
    case 'reject':
      return 'reject'
    case 'submit_input':
    case 'submit_form':
      return 'send'
    case 'acknowledge':
    default:
      return 'confirm'
  }
}

function renderActionIcon(
  action: UserActionCardAction,
  completed: boolean
): ReactElement {
  if (completed) {
    return <CheckIcon size={15} weight="bold" />
  }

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

function normalizeTone(tone: UserActionCardTone): ActionCardTone {
  return tone === 'danger' ? 'error' : tone
}

function selectCardTone(card: {
  icon: UserActionCardIcon
  tone: UserActionCardTone
}): ActionCardTone {
  return card.icon === 'plugin' ? 'warning' : normalizeTone(card.tone)
}

function shouldDisableAfterCompletion(
  card: Extract<ContentBlock, { type: 'user-action-card' }>['card'],
  action: UserActionCardAction
): boolean {
  return (
    action.disableAfterClick === true || (action.kind === 'enable_prompt_features' && card.blocking)
  )
}

function buildActionCompletionKey(
  sessionId: string,
  cardId: string,
  action: UserActionCardAction,
  index: number
): string {
  return `${sessionId}:${cardId}:${index}:${action.kind}:${action.label}`
}

function isActionCompleted(key: string): boolean {
  if (completedActionKeys.has(key)) {
    return true
  }

  try {
    return window.localStorage.getItem(`${CompletedActionStoragePrefix}${key}`) === '1'
  } catch {
    return false
  }
}

function markActionCompleted(key: string): void {
  completedActionKeys.add(key)
  try {
    window.localStorage.setItem(`${CompletedActionStoragePrefix}${key}`, '1')
  } catch {
    // localStorage may be unavailable in restricted renderer contexts; the in-memory guard remains.
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && !value.isBlank ? value : undefined
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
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

  return typeof value === 'string' && icons.has(value as UserActionCardActionIcon)
    ? (value as UserActionCardActionIcon)
    : undefined
}

function normalizeTextInput(value: unknown): UserActionCardTextInput | undefined {
  if (!isRecord(value)) {
    return undefined
  }

  return {
    placeholder: optionalString(value.placeholder),
    required: optionalBoolean(value.required),
    maxLength: isNumber(value.maxLength) ? value.maxLength : undefined,
  }
}

function normalizeUserActionCardAction(value: unknown): Nullable<UserActionCardAction> {
  if (!isRecord(value)) {
    return null
  }

  const label = optionalString(value.label)
  if (!label) {
    return null
  }

  const base = {
    label,
    completedLabel: optionalString(value.completedLabel),
    icon: normalizeActionIcon(value.icon),
    completedDescription: optionalString(value.completedDescription),
    disableAfterClick: optionalBoolean(value.disableAfterClick),
  }

  switch (value.kind) {
    case 'enable_prompt_features':
      return {
        ...base,
        kind: 'enable_prompt_features',
        promptFeatures: Array.isArray(value.promptFeatures)
          ? value.promptFeatures.filter(
              (feature): feature is string => typeof feature === 'string'
            )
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
  const rawActions = Array.isArray(rawCard.actions) ? rawCard.actions : []

  return rawActions.flatMap((action) => {
    const normalizedAction = normalizeUserActionCardAction(action)
    return normalizedAction ? [normalizedAction] : []
  })
}

function fieldHtmlId(cardId: string, fieldId: string): string {
  return `user-action-form-${cardId}-${fieldId}`
}

function UserActionFormFields({
  cardId,
  form,
  values,
  errors,
  disabled,
  onChange,
}: {
  cardId: string
  form: UserActionForm
  values: FormDraftValues
  errors: FormErrors
  disabled: boolean
  onChange: (fieldId: string, value: FormDraftValue) => void
}): ReactElement {
  const { t } = useI18n()

  return (
    <div className={form.layout === 'grid' ? styles.formGrid : styles.formStack}>
      {getFormFields(form).map((field) => {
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

        if (field.type === 'textarea') {
          return (
            <div key={field.id} className={styles.formField}>
              {label}
              <Textarea
                id={id}
                size="sm"
                className={styles.formTextarea}
                disabled={disabled}
                value={typeof value === 'string' ? value : ''}
                maxLength={field.maxLength}
                placeholder={field.placeholder}
                aria-invalid={!!error}
                onChange={(event) => onChange(field.id, event.currentTarget.value)}
              />
              {help}
            </div>
          )
        }

        if (field.type === 'select') {
          return (
            <div key={field.id} className={styles.formField}>
              {label}
              <Select
                id={id}
                size="sm"
                disabled={disabled}
                value={typeof value === 'string' && !value.isBlank ? value : undefined}
                placeholder={field.placeholder ?? t('userActionForm.selectPlaceholder')}
                options={field.options ?? []}
                onChange={(next) => onChange(field.id, next)}
              />
              {help}
            </div>
          )
        }

        if (field.type === 'radio') {
          return (
            <div key={field.id} className={styles.formField}>
              {label}
              <RadioGroup
                className={styles.formOptionGroup}
                value={typeof value === 'string' ? value : ''}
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
        }

        if (field.type === 'checkbox') {
          return (
            <div key={field.id} className={styles.formField}>
              <div className={styles.formCheckboxRow}>
                <Checkbox
                  id={id}
                  size="sm"
                  checked={value === true}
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
        }

        if (field.type === 'checkboxes') {
          const selectedValues = Array.isArray(value) ? value : []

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
                          <span className={styles.formOptionDescription}>
                            {option.description}
                          </span>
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

        return (
          <div key={field.id} className={styles.formField}>
            {label}
            <Input
              id={id}
              size="sm"
              type="text"
              inputMode={field.type === 'number' ? 'decimal' : undefined}
              disabled={disabled}
              value={typeof value === 'string' ? value : ''}
              maxLength={field.maxLength}
              placeholder={field.placeholder}
              aria-invalid={!!error}
              onChange={(event) => onChange(field.id, event.currentTarget.value)}
            />
            {help}
          </div>
        )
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
  const card = block.card
  const actionEntries = useMemo<UserActionEntry[]>(
    () =>
      getCardActions(card).map((action, index) => ({
        action,
        key: buildActionCompletionKey(sessionId, card.id, action, index),
      })),
    [card, sessionId]
  )
  const [completedActionKey, setCompletedActionKey] = useState<Nullable<string>>(
    () =>
      actionEntries.find(
        (entry) => shouldDisableAfterCompletion(card, entry.action) && isActionCompleted(entry.key)
      )?.key ?? null
  )
  const [pendingActionKey, setPendingActionKey] = useState<Nullable<string>>(null)
  const [inputActionKey, setInputActionKey] = useState<Nullable<string>>(null)
  const [inputValue, setInputValue] = useState('')
  const [formValues, setFormValues] = useState<FormDraftValues>(() =>
    buildInitialFormValues(card.form)
  )
  const [formErrors, setFormErrors] = useState<FormErrors>({})
  const [hidden, setHidden] = useState(false)
  const completedActionKeyRef = useRef(completedActionKey)
  const pendingActionKeyRef = useRef<Nullable<string>>(pendingActionKey)
  const settledRef = useRef(false)
  const activeInputEntry = actionEntries.find((entry) => entry.key === inputActionKey) ?? null
  const completedEntry = actionEntries.find((entry) => entry.key === completedActionKey) ?? null

  useEffect(() => {
    const nextCompletedActionKey =
      actionEntries.find(
        (entry) => shouldDisableAfterCompletion(card, entry.action) && isActionCompleted(entry.key)
      )?.key ?? null
    completedActionKeyRef.current = nextCompletedActionKey
    setCompletedActionKey(nextCompletedActionKey)
    setInputActionKey(null)
    setInputValue('')
    setFormValues(buildInitialFormValues(card.form))
    setFormErrors({})
    setHidden(false)
    settledRef.current = !!nextCompletedActionKey
  }, [actionEntries, card])

  useEffect(() => {
    completedActionKeyRef.current = completedActionKey
  }, [completedActionKey])

  useEffect(() => {
    pendingActionKeyRef.current = pendingActionKey
  }, [pendingActionKey])

  useEffect(() => {
    if (!card.timeoutMs || card.timeoutMs <= 0) {
      return undefined
    }

    const timer = window.setTimeout(() => {
      if (settledRef.current || pendingActionKeyRef.current) {
        return
      }
      settledRef.current = true
      setHidden(true)
      void onActionComplete?.({
        actionKind: 'timeout',
        approved: false,
        message: '用户动作卡片超时未处理。',
        timedOut: true,
      })
      onDismiss?.()
    }, card.timeoutMs)

    return () => window.clearTimeout(timer)
  }, [card.id, card.timeoutMs, onActionComplete, onDismiss])

  const finishAction = (
    entry: UserActionEntry,
    resolution: UserActionResolution
  ): void => {
    if (shouldDisableAfterCompletion(card, entry.action)) {
      markActionCompleted(entry.key)
    }
    completedActionKeyRef.current = entry.key
    setCompletedActionKey(entry.key)
    setInputActionKey(null)
    setInputValue('')
    setFormErrors({})
    settledRef.current = true

    void Promise.resolve(onActionComplete?.(resolution)).finally(() => {
      pendingActionKeyRef.current = null
      setPendingActionKey(null)
    })
  }

  const submitAction = (entry: UserActionEntry, message?: string): void => {
    const { action } = entry
    if (disabled || pendingActionKeyRef.current) {
      return
    }

    const completedAndDisabled =
      completedActionKeyRef.current === entry.key && shouldDisableAfterCompletion(card, action)
    if (completedAndDisabled) {
      return
    }

    if (action.kind === 'submit_form') {
      if (!card.form) {
        return
      }

      const validation = validateUserActionForm(card.form, formValues, t)
      setFormErrors(validation.errors)
      if (!Object.keys(validation.errors).isEmpty) {
        return
      }

      pendingActionKeyRef.current = entry.key
      setPendingActionKey(entry.key)
      finishAction(entry, {
        actionKind: action.kind,
        approved: true,
        values: validation.values,
      })
      return
    }

    const inputConfig =
      action.kind === 'submit_input' || action.kind === 'reject' ? action.input : undefined
    if (inputConfig && message === undefined) {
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
    if (action.kind !== 'submit_input' && action.kind !== 'reject') {
      return false
    }
    if (!action.input?.required) {
      return false
    }
    return inputValue.trim().isBlank
  }

  if (hidden) {
    return null
  }

  return (
    <ActionCard
      className={`velar-action-card-chromeless ${styles.card}`}
      tone={selectCardTone(card)}
      icon={renderCardIcon(card.icon)}
      title={card.title}
      description={
        completedEntry?.action.completedDescription ?? card.description
      }
      actions={
        !actionEntries.isEmpty || onDismiss ? (
          <>
            {actionEntries.map((entry) => {
              const { action } = entry
              const isCompleted = completedActionKey === entry.key
              const buttonDisabled =
                disabled ||
                !!pendingActionKey ||
                (action.kind === 'enable_prompt_features' &&
                  normalizePromptFeatures(action.promptFeatures).isEmpty) ||
                (isCompleted && shouldDisableAfterCompletion(card, action))

              return (
                <ActionCardIconButton
                  key={entry.key}
                  label={isCompleted && action.completedLabel ? action.completedLabel : action.label}
                  disabled={buttonDisabled}
                  tone={action.kind === 'reject' ? 'danger' : 'default'}
                  onClick={() => submitAction(entry)}
                >
                  {renderActionIcon(action, isCompleted)}
                </ActionCardIconButton>
              )
            })}
            {onDismiss ? (
              <ActionCardIconButton
                label={t('sessionStickyDock.dismissAria')}
                title={t('sessionStickyDock.dismissAria')}
                onClick={onDismiss}
              >
                <XIcon size={15} weight="bold" />
              </ActionCardIconButton>
            ) : null}
          </>
        ) : null
      }
    >
      {card.form ? (
        <UserActionFormFields
          cardId={card.id}
          form={card.form}
          values={formValues}
          errors={formErrors}
          disabled={disabled || !!pendingActionKey || !!completedActionKey}
          onChange={(fieldId, value) => {
            setFormValues((current) => ({
              ...current,
              [fieldId]: value,
            }))
            setFormErrors((current) => {
              if (!current[fieldId]) {
                return current
              }
              const next = { ...current }
              delete next[fieldId]
              return next
            })
          }}
        />
      ) : null}
      {activeInputEntry ? (
        <div className={styles.inputPanel}>
          <Textarea
            size="sm"
            className={styles.inputTextarea}
            value={inputValue}
            maxLength={
              activeInputEntry.action.kind === 'submit_input' ||
              activeInputEntry.action.kind === 'reject'
                ? activeInputEntry.action.input?.maxLength
                : undefined
            }
            placeholder={
              activeInputEntry.action.kind === 'submit_input' ||
              activeInputEntry.action.kind === 'reject'
                ? activeInputEntry.action.input?.placeholder
                : undefined
            }
            onChange={(event) => setInputValue(event.currentTarget.value)}
            autoFocus
          />
          <div className={styles.inputActions}>
            <ActionCardIconButton
              label={t('confirmation.back')}
              onClick={() => {
                setInputActionKey(null)
                setInputValue('')
              }}
            >
              <XIcon size={15} weight="bold" />
            </ActionCardIconButton>
            <ActionCardIconButton
              label={activeInputEntry.action.label}
              disabled={!!pendingActionKey || isInputSubmitDisabled(activeInputEntry)}
              tone={activeInputEntry.action.kind === 'reject' ? 'danger' : 'default'}
              onClick={() => submitAction(activeInputEntry, inputValue)}
            >
              {renderActionIcon(activeInputEntry.action, false)}
            </ActionCardIconButton>
          </div>
        </div>
      ) : null}
      {card.timeoutMs && card.timeoutMs > 0 ? (
        <div className={styles.timeoutTrack} aria-hidden="true">
          <span
            className={styles.timeoutFill}
            style={{ animationDuration: `${card.timeoutMs}ms` }}
          />
        </div>
      ) : null}
    </ActionCard>
  )
}
