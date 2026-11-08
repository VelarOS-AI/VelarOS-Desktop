import type { InteractionBlock } from '@velaros/ipc/protocol'

import { isArray, isPlainObject, isString, isUndefined } from '@velaros-ai/velaros/core'

/**
 * 与用户的交互卡沿用可靠 notice 通道：模型的提问、表单、确认与能力申请，以及宿主要用户点头的危险命令和登录墙，
 * 每个请求一张卡，画在运行消息里；回答、跳过或运行收尾都原位更新这张卡。
 */
export const ConversationInteractionNotice = 'conversation-interaction'

/** 一张交互卡的整份内容，外加它所在的运行。 */
export type ConversationInteractionProjection = Omit<InteractionBlock, 'type'> & { runId: string }

/** 说明与回答文字的上限，同 Platform 的约定。 */
export const ConversationInteractionLimits = Object.freeze({
  messageChars: 8000,
  answerChars: 8000,
})

const InteractionKinds = ['choice', 'form', 'input', 'confirm', 'danger', 'login', 'capability']

const InteractionStatuses = ['pending', 'answered', 'declined', 'expired']

const InteractionFieldKinds = ['text', 'number', 'boolean', 'choice']

/** 只接受种类、状态已知，说明与回答都在约定长度里的交互卡。 */
export function isConversationInteractionProjection(
  value: unknown
): value is ConversationInteractionProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.runId) &&
    isString(value.kind) &&
    InteractionKinds.includes(value.kind) &&
    isString(value.status) &&
    InteractionStatuses.includes(value.status) &&
    isString(value.message) &&
    value.message.length <= ConversationInteractionLimits.messageChars &&
    (isUndefined(value.options) || isInteractionOptions(value.options)) &&
    (isUndefined(value.fields) ||
      (isArray(value.fields) &&
        value.fields.every(
          (field) =>
            isPlainObject(field) &&
            isString(field.id) &&
            isString(field.label) &&
            isString(field.kind) &&
            InteractionFieldKinds.includes(field.kind) &&
            (isUndefined(field.options) || isInteractionOptions(field.options))
        ))) &&
    (isUndefined(value.operation) ||
      (isPlainObject(value.operation) && isString(value.operation.label))) &&
    (isUndefined(value.answer) || isPlainObject(value.answer))
  )
}

function isInteractionOptions(
  value: unknown
): value is NonNullable<ConversationInteractionProjection['options']> {
  return (
    isArray(value) &&
    value.every((option) => isPlainObject(option) && isString(option.id) && isString(option.label))
  )
}
