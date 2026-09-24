import type {
  AppLocale,
  ConfirmationRequestDetail,
  StreamAwaitingConfirmationPayload,
  StreamAwaitingInputPayload,
  UserActionCard,
  UserActionCardResult,
  UserActionFormField,
  UserActionFormValue,
} from '@velaros/ipc/protocol'
import { isArray, isNonBlankString, isNull, isPlainObject, isString } from '@velaros-ai/core'
import {
  type InteractionField,
  type InteractionOption,
  type InteractionRequest,
  interactionQuestions,
} from '@velaros-ai/velaros/act/agents'

import type { ConversationSessionEvent } from '../../domain/types/ConversationTypes'

type Interaction = Extract<ConversationSessionEvent, { type: 'interaction' }>['request']

/** 卡片上的按钮与提示按界面语言给；和宿主指令挑回复语言用的是同一个 locale。 */
const QuestionCopy = {
  'zh-CN': { submit: '提交', skip: '跳过', other: '其他（可选）' },
  'en-US': { submit: 'Submit', skip: 'Skip', other: 'Other (optional)' },
} as const satisfies Record<AppLocale, Record<string, string>>

/** 选项题的选择与另写的回答在表单里的格子。 */
const ChoicesFieldId = 'choices'
const TextFieldId = 'text'

/** 这个交互是不是画成表单卡的提问（带选项或表单的 ask）；其余提问走输入框回答。 */
export function isQuestion(request: Interaction): boolean {
  return !isNull(interactionQuestions.read(request))
}

/**
 * 审批选项里的操作身份（危险命令的命令与工作目录）转成确认卡认识的授权详情；
 * 模型自己发起的确认没有详情，卡片按确认文案显示。
 */
export function confirmationDetail(request: Interaction): ConfirmationRequestDetail | undefined {
  const detail = request.detail
  if (!isPlainObject(detail) || !isPlainObject(detail.operation)) return undefined
  const { label, target } = detail.operation
  if (!isNonBlankString(label)) return undefined
  const authorization: { label: string; target?: string; scope: 'call' } = { label, scope: 'call' }
  if (isNonBlankString(target)) authorization.target = target
  return { kind: 'operation-authorization', authorization }
}

/** 选项题与表单题的卡片身份：由交互身份派生，同一问题重放不会叠出第二张。 */
export function questionCardId(request: Interaction): string {
  return `interaction:${request.id}`
}

/** 带选项或表单的提问画成一张阻塞表单卡；只有一句话的问题、确认与能力请求返回 null。 */
export function questionCard(
  request: Interaction,
  locale: AppLocale = 'zh-CN'
): Nullable<UserActionCard> {
  const question = interactionQuestions.read(request)
  if (!question) return null
  const copy = QuestionCopy[locale]
  return {
    id: questionCardId(request),
    title: question.message,
    description: '',
    tone: 'info',
    icon: 'info',
    blocking: true,
    actions: [
      { kind: 'submit_form', label: copy.submit, icon: 'send', disableAfterClick: true },
      { kind: 'reject', label: copy.skip, icon: 'reject', disableAfterClick: true },
    ],
    form: { fields: formFields(question, copy.other), submitLabel: copy.submit },
    createdAt: Date.now(),
  }
}

/**
 * 卡片结果转回 Platform 约定的回答：提交给选中的选项 id 或各项的值，跳过给 declined 与理由。
 * 值的类型与范围由 Platform 按原问题再核对一遍，这里只做字段搬运。
 */
export function questionAnswer(
  request: Interaction,
  result?: UserActionCardResult
): Record<string, unknown> {
  const question = interactionQuestions.read(request)
  if (!result || !question || result.actionKind !== 'submit_form') {
    const answer: Record<string, unknown> = { declined: true }
    if (isNonBlankString(result?.message)) answer.reason = result.message
    return answer
  }
  const values = result.values ?? {}
  if (question.options) {
    const answer: Record<string, unknown> = { choices: asList(values[ChoicesFieldId]) }
    if (isNonBlankString(values[TextFieldId])) answer.text = values[TextFieldId]
    return answer
  }
  return { values }
}

function formFields(question: InteractionRequest, otherLabel: string): UserActionFormField[] {
  if (question.options) {
    const fields: UserActionFormField[] = [
      {
        id: ChoicesFieldId,
        type: question.multiple ? 'checkboxes' : 'radio',
        label: '',
        // 允许另写时，选项可以不选
        required: !question.allowText,
        options: formOptions(question.options),
      },
    ]
    if (question.allowText)
      fields.push({ id: TextFieldId, type: 'textarea', label: otherLabel, required: false })
    return fields
  }
  return (question.fields ?? []).map(formField)
}

function formField(field: InteractionField): UserActionFormField {
  const shared = {
    id: field.id,
    label: field.label,
    required: field.required ?? false,
    placeholder: field.placeholder,
  }
  switch (field.kind) {
    case 'text':
      return { ...shared, type: 'text' }
    case 'number':
      return { ...shared, type: 'number' }
    case 'boolean':
      return { ...shared, type: 'checkbox' }
    case 'choice':
      return {
        ...shared,
        type: field.multiple ? 'checkboxes' : 'radio',
        options: formOptions(field.options ?? []),
      }
  }
}

function formOptions(
  options: readonly InteractionOption[]
): NonNullable<UserActionFormField['options']> {
  return options.map((option) => ({
    value: option.id,
    label: option.label,
    description: option.description,
    recommended: option.recommended,
  }))
}

/** 单选给的是一个值，多选给的是列表；统一成列表。 */
function asList(value?: UserActionFormValue): string[] {
  if (isArray(value)) return value.filter(isString)
  return isString(value) && value ? [value] : []
}

/**
 * 交互请求投影成界面的等待状态：一句话的问题走输入框；带选项或表单的提问是一张阻塞表单卡；
 * 确认与能力请求是确认卡，危险命令这类带操作身份的确认附上授权详情。
 */
export function awaitingState(
  runId: string,
  request: Interaction,
  locale?: AppLocale
): StreamAwaitingConfirmationPayload | StreamAwaitingInputPayload {
  const card = questionCard(request, locale)
  if (request.kind === 'input' && !card)
    return { kind: 'awaiting-input', executionId: runId, question: request.message }
  const state: StreamAwaitingConfirmationPayload = {
    kind: 'awaiting-confirmation',
    executionId: runId,
    confirmationId: request.id,
    confirmationMessage: request.message,
  }
  if (card) state.userActionCards = [card]
  const detail = confirmationDetail(request)
  if (detail) state.confirmationDetail = detail
  return state
}
