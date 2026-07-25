import { isNonBlankString, isPlainObject } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { WebConversationProtocolVersion,type WebWireToolCallEnvelope } from '@velaros-ai/core/types'

function requiredString(value: unknown, field: string): string {
  if (!isNonBlankString(value)) throw new AppError('VALIDATION', `网页会话工具调用缺少 ${field}。`)
  return value.trim()
}

/** 唯一官网工具协议的主进程边界校验。 */
export function normalizeWebWireToolCallEnvelope(value: unknown): WebWireToolCallEnvelope {
  if (!isPlainObject(value) || !isPlainObject(value.input))
    throw new AppError('VALIDATION', '网页会话工具调用格式无效。')
  return {
    protocolVersion: WebConversationProtocolVersion,
    contractId: requiredString(value.contractId, 'contractId'),
    catalogRevision: requiredString(value.catalogRevision, 'catalogRevision'),
    toolCallId: requiredString(value.toolCallId, 'toolCallId'),
    toolName: requiredString(value.toolName, 'toolName'),
    input: value.input,
  }
}
