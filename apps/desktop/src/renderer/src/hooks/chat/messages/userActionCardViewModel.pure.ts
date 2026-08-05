import { isArray, isBlank, isBoolean, isEmpty, isNonBlankString, isNull, isNumber, isPresent, isRecord, isString, numberOrNull, optionalWhen, optionalWhenLazy, toNullable,toOptional, trimmedStringOrEmpty } from '@velaros-ai/core'
import type {
  FormDraftValue,
  FormDraftValues,
  FormErrors,
  UserActionCardTimeoutHandlers,
  UserActionEntry,
  UserActionResolution,
} from '@velaros-ai/ui/conversation'
import { buildActionCompletionKey } from '@velaros-ai/ui/conversation'
import type {
  ChatPromptFeatureId,
  ContentBlock,
  ConversationCardResolution,
  UserActionCard,
  UserActionCardAction,
  UserActionCardActionIcon,
  UserActionCardTextInput,
  UserActionFormField,
  UserActionFormFieldType,
  UserActionFormValue,
} from '@velaros-ai/ui/conversation/contracts'

import type { MessageKey, TranslateParams } from '@/i18n'
import { projectPromptFeaturesForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

// 视图契约类型单源住投影层，本 hook-logic 模型消费并转出供宿主消费者复用。
export type {
  FormDraftValue,
  FormDraftValues,
  FormErrors,
  UserActionCardTimeoutHandlers,
  UserActionEntry,
  UserActionResolution,
}

export const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

/**
 * 非阻塞卡的**自动折叠**时长（纯展示防堆积）。
 *
 * 这不是超时：到点只把卡收成一行并留展开入口，**不结算、不落 resolution、不禁用按钮**。
 * 旧实现把它当"结算"用（写 timedOut 到 localStorage + 回一条 `actionKind:'timeout'`），
 * 结果是离开工位 21 秒回来那张"批准开启 office 插件"已经永久灰死，翻旧会话时历史卡还会在
 * 滚到它的那一帧被 0ms 定时器判超时并写盘。真超时语义现在只由调用方显式传 `timeoutMs` 表达。
 */
export const DefaultNonBlockingCardAutoCollapseMs = 20_000

export type Translate = (key: MessageKey, params?: TranslateParams) => string

const UserActionFormFieldTypes = new Set<UserActionFormFieldType>([
  'text',
  'textarea',
  'number',
  'select',
  'radio',
  'checkbox',
  'checkboxes',
])

type UserActionForm = NonNullable<UserActionCard['form']>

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
  return projectPromptFeaturesForConversationUi(features)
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

/**
 * 从**已落盘的结算记录**推出「哪一个动作被点过」。
 *
 * 单源判据：block 上的 `resolution`。旧实现读的是 localStorage 里一串
 * `sessionId:cardId:index:kind:label` 完成键——那份既不跟着会话存档走（换台机器全复活），
 * 也永不回收。同 kind 有多个按钮时取第一个：卡片只用它渲染 completedLabel/completedDescription，
 * 不参与任何权限判定。
 */
export function getCompletedActionKey(
  resolution: LooseOptional<ConversationCardResolution>,
  entries: readonly UserActionEntry[]
): Nullable<string> {
  if (!resolution) return null

  const entry = entries.find((candidate) => candidate.action.kind === resolution.actionKind)
  return entry?.key ?? null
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

/**
 * **真超时**时长：只认调用方显式声明的 `timeoutMs`。
 *
 * 到点会结算（落 `actionKind:'timeout'` 的 resolution、按钮失效）。因此绝不能给非阻塞卡兜底一个
 * 默认值——那等于把一个纯展示性的防堆积策略实现成不可逆的能力剥夺。
 */
export function resolveEffectiveTimeoutMs(
  card: Pick<Extract<ContentBlock, { type: 'user-action-card' }>['card'], 'blocking' | 'timeoutMs'>
): Nullable<number> {
  return card.timeoutMs && card.timeoutMs > 0 ? card.timeoutMs : null
}

/**
 * **自动折叠**时长：非阻塞且没有显式超时的卡，到点收成一行（可展开），不结算。
 * 阻塞卡永不自动折叠——它正挡着执行，收起来等于把用户困在一个看不见的门前。
 */
export function resolveAutoCollapseMs(
  card: Pick<Extract<ContentBlock, { type: 'user-action-card' }>['card'], 'blocking' | 'timeoutMs'>
): Nullable<number> {
  if (card.blocking) return null
  if (card.timeoutMs && card.timeoutMs > 0) return null

  return DefaultNonBlockingCardAutoCollapseMs
}

/** 到点时刻是否早于本次挂载：历史卡一律不结算（fail-open），只可能已经折叠。 */
export function shouldSettleCardTimeout(input: {
  createdAt: LooseOptional<number>
  timeoutMs: number
  mountedAt: number
}): boolean {
  if (!input.createdAt) return true

  return input.createdAt + input.timeoutMs > input.mountedAt
}
