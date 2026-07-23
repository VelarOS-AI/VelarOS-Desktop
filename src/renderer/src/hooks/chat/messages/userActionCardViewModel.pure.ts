import { isArray, isBlank, isBoolean, isEmpty, isNonBlankString, isNull, isNumber, isPresent, isRecord, isString, numberOrNull, optionalWhen, optionalWhenLazy, toNullable,toOptional, trimmedStringOrEmpty } from '@velaros/core'
import { normalizePromptFeatures as normalizeKnownPromptFeatures } from '@velaros/core/constants/promptFeatures'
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
} from '@velaros/core/types'

import {
  buildActionCompletionKey,
  isActionCompleted,
  shouldDisableAfterCompletion,
} from '@utils/chat/userActionCard.utils'
import type { MessageKey, TranslateParams } from '@/i18n'

export const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
export const DefaultNonBlockingCardTimeoutMs = 20_000

export type ActionCardTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'
export type FormDraftValue = string | boolean | string[]
export type FormDraftValues = Record<string, FormDraftValue>
export type FormErrors = Record<string, string>
export type Translate = (key: MessageKey, params?: TranslateParams) => string

export interface UserActionEntry {
  action: UserActionCardAction
  key: string
}

export interface UserActionCardTimeoutHandlers {
  onActionComplete?: (resolution: UserActionResolution) => void | Promise<void>
  onDismiss?: () => void
}

export type UserActionResolution = {
  actionKind: UserActionCardAction['kind'] | 'timeout' | 'skip'
  approved: boolean
  message?: string
  values?: Record<string, UserActionFormValue>
  timedOut?: boolean
}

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

export function getFormFields(form: LooseOptional<UserActionForm>): UserActionFormField[] {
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

export function buildInitialFormValues(fields: readonly UserActionFormField[]): FormDraftValues {
  if (isEmpty(fields)) return {}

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
    if (isBlank(text)) return ''
    const parsed = +text
    return Number.isFinite(parsed) ? parsed : null
  }

  return trimmedStringOrEmpty(value)
}

export function validateUserActionForm(
  fields: readonly UserActionFormField[],
  draft: FormDraftValues,
  t: Translate
): { errors: FormErrors; values: Record<string, UserActionFormValue> } {
  const errors: FormErrors = {}
  const values: Record<string, UserActionFormValue> = {}

  for (const field of fields) {
    const draftValue = draft[field.id]
    const normalized = normalizeFieldValue(field, draftValue)
    const fieldIsEmpty =
      isNull(normalized) ||
      (isString(normalized) && isBlank(normalized)) ||
      (isArray(normalized) && isEmpty(normalized)) ||
      (field.type === 'checkbox' && field.required && !normalized)

    if (field.required && fieldIsEmpty) {
      errors[field.id] = t('userActionForm.requiredError')
      continue
    }
    if (field.type === 'number') {
      const raw = trimmedStringOrEmpty(draftValue)
      if (!isBlank(raw) && isNull(normalized)) {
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

export function normalizePromptFeatures(features: readonly string[]): ChatPromptFeatureId[] {
  return normalizeKnownPromptFeatures(features as readonly ChatPromptFeatureId[])
}

export function getDefaultActionIcon(action: UserActionCardAction): UserActionCardActionIcon {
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

export function shouldRenderTextAction(action: UserActionCardAction): boolean {
  return (
    action.kind === 'acknowledge' ||
    action.kind === 'enable_prompt_features' ||
    action.kind === 'reject' ||
    action.kind === 'submit_form'
  )
}

export function getTextActionLabel(action: UserActionCardAction, t: Translate): string {
  if (action.label.trim()) return action.label

  switch (action.kind) {
    case 'acknowledge':
    case 'enable_prompt_features':
      return t('common.approve')
    case 'reject':
      return t('common.reject')
    default:
      return action.label
  }
}

export function normalizeTone(tone: UserActionCardTone): ActionCardTone {
  return tone === 'danger' ? 'error' : tone
}

export function selectCardTone(card: {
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
    'plan',
    'target',
    'open',
    'send',
    'reject',
    'input',
    'tool',
    'workspace',
    'memory',
  ])

  return optionalWhenLazy(
    isString(value) && icons.has(value as UserActionCardActionIcon),
    () => value as UserActionCardActionIcon
  )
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

export function getCardActions(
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

export function buildActionEntries(
  sessionId: string,
  card: Extract<ContentBlock, { type: 'user-action-card' }>['card']
): UserActionEntry[] {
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
}

export function getCompletedActionKey(
  card: Pick<Extract<ContentBlock, { type: 'user-action-card' }>['card'], 'blocking'>,
  entries: readonly UserActionEntry[]
): Nullable<string> {
  for (const entry of entries) {
    if (shouldDisableAfterCompletion(card, entry.action) && isActionCompleted(entry.key))
      return entry.key
  }

  return null
}

function buildTextInputSignature(input: LooseOptional<UserActionCardTextInput>): unknown {
  if (!input) return null

  return {
    placeholder: toNullable(input.placeholder),
    required: !!input.required,
    maxLength: toNullable(input.maxLength),
  }
}

function buildActionSignature(action: UserActionCardAction): unknown {
  const base = {
    kind: action.kind,
    label: action.label,
    completedLabel: toNullable(action.completedLabel),
    icon: toNullable(action.icon),
    completedDescription: toNullable(action.completedDescription),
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
    placeholder: toNullable(field.placeholder),
    help: toNullable(field.help),
    options: field.options ?? [],
    min: toNullable(field.min),
    max: toNullable(field.max),
    step: toNullable(field.step),
    maxLength: toNullable(field.maxLength),
    defaultValue: toNullable(field.defaultValue),
  }
}

export function buildCardStateKey({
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
          layout: toNullable(card.form.layout),
          fields: formFields.map(buildFormFieldSignature),
        }
      : null,
  })
}

export function fieldHtmlId(cardId: string, fieldId: string): string {
  return `user-action-form-${cardId}-${fieldId}`
}

export function resolveEffectiveTimeoutMs(
  card: Pick<Extract<ContentBlock, { type: 'user-action-card' }>['card'], 'blocking' | 'timeoutMs'>
): Nullable<number> {
  return card.timeoutMs && card.timeoutMs > 0
    ? card.timeoutMs
    : toNullable(optionalWhen(!card.blocking, DefaultNonBlockingCardTimeoutMs))
}
