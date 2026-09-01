import { isNonBlankString, isPlainObject } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { WebConversationProtocolVersion, type WebWireToolCallEnvelope } from '@velaros/ipc'

import { observeInboundToolCall } from './WireContractObserver'

function requiredString(value: unknown, field: string): string {
  if (!isNonBlankString(value)) throw new AppError('VALIDATION', `网页会话工具调用缺少 ${field}。`)
  return value.trim()
}

/**
 * 唯一官网工具协议的主进程边界校验。
 *
 * 这里的手写校验是**当前权威**；`observeInboundToolCall` 只是迁移期观察器，它的判决不参与放行
 * （见 `WireContractObserver` 的说明）。两份 wire 合一之后，这里应当直接换成 surface-protocol
 * 的 schema 解析，观察器随之删除。
 */
export function normalizeWebWireToolCallEnvelope(value: unknown): WebWireToolCallEnvelope {
  if (!isPlainObject(value) || !isPlainObject(value.input))
    throw new AppError('VALIDATION', '网页会话工具调用格式无效。')
  observeInboundToolCall(value)
  return {
    protocolVersion: WebConversationProtocolVersion,
    contractId: requiredString(value.contractId, 'contractId'),
    catalogRevision: requiredString(value.catalogRevision, 'catalogRevision'),
    toolCallId: requiredString(value.toolCallId, 'toolCallId'),
    toolName: requiredString(value.toolName, 'toolName'),
    input: value.input,
  }
}
