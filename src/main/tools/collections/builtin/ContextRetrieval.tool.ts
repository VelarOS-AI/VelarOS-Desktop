import { z } from 'zod'

import { DynamicHandlesMarker, PinnedEvidenceMarker } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'
import { readEvidenceSchema, readToolPayloadSchema, retrieveChatContextSchema, searchConversationHistorySchema, searchTerminalOutputSchema } from './ContextRetrieval'
import type { ReadEvidenceInput, ReadToolPayloadInput, RetrieveChatContextInput, SearchConversationHistoryInput, SearchTerminalOutputInput } from './ContextRetrieval'

const searchConversationHistory: VelaTool<SearchConversationHistoryInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '搜索较早的可见聊天记录。',
    suitable: ['需要从历史对话中找文件名、错误、决策或用户意图。'],
    forbidden: ['不要用它读取工作区当前文件内容。'],
    usage: ['传聚焦 query；按需调整 maxResults 和 maxChars。'],
    examples: ['搜索决策：search_conversation_history({ query: "auth decision" })。'],
    notes: ['只返回匹配消息摘要和 message handle。'],
  }),
  schema: searchConversationHistorySchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.conversation) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '上下文检索服务不可用。')
    }

    return ctx.conversation.searchConversationHistory({
      sessionId: ctx.sessionId,
      query: input.query,
      maxResults: toNullable(input.maxResults),
      maxChars: toNullable(input.maxChars),
    })
  },
}

const readEvidence: VelaTool<ReadEvidenceInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '读取 Context OS evidence ledger 记录。',
    suitable: ['需要查看已固定或调试视图中的证据详情。'],
    forbidden: ['不要把 stale 或 reread-required evidence 直接用于修改。'],
    usage: ['传 evidenceId；按需传 maxChars。'],
    examples: ['读取证据：read_evidence({ evidenceId: "ev_123" })。'],
    notes: ['过期证据必须重新读取工作区文件后再用于编辑。'],
  }),
  schema: readEvidenceSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.conversation) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '上下文检索服务不可用。')
    }

    return ctx.conversation.readEvidence({
      sessionId: ctx.sessionId,
      evidenceId: input.evidenceId,
      maxChars: toNullable(input.maxChars),
    })
  },
}

const readToolPayload: VelaTool<ReadToolPayloadInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '按 toolCallId 读取保存的工具 payload。',
    suitable: ['当前摘要不足，需要查看历史工具结果。'],
    forbidden: ['不要重复读取同一 payload。'],
    usage: ['传 toolCallId 和 reason；按需传 maxChars。'],
    examples: ['读取工具结果：read_tool_payload({ toolCallId: "call_abc", reason: "need full diff" })。'],
    notes: ['toolCallId 不带 tool: 前缀。'],
  }),
  schema: readToolPayloadSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.conversation) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '上下文检索服务不可用。')
    }

    return ctx.conversation.readToolPayload({
      sessionId: ctx.sessionId,
      toolCallId: input.toolCallId,
      reason: input.reason,
      maxChars: toNullable(input.maxChars),
    })
  },
}

const searchTerminalOutput: VelaTool<SearchTerminalOutputInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '搜索已保存的内部终端日志片段。',
    suitable: ['需要从历史终端日志中找错误、命令或路径。'],
    forbidden: ['不要用它确认工作区当前状态。'],
    usage: ['传聚焦 query；按需调整 maxResults 和 maxChars。'],
    examples: ['搜索失败：search_terminal_output({ query: "TypeError" })。'],
    notes: ['当前状态仍要用工作区工具确认。'],
  }),
  schema: searchTerminalOutputSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.conversation) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '上下文检索服务不可用。')
    }

    return ctx.conversation.searchTerminalOutput({
      sessionId: ctx.sessionId,
      query: input.query,
      maxResults: toNullable(input.maxResults),
      maxChars: toNullable(input.maxChars),
    })
  },
}

const retrieveChatContext: VelaTool<RetrieveChatContextInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '按需取回已压缩的历史上下文 payload。',
    suitable: [`${DynamicHandlesMarker} 摘要与 ${PinnedEvidenceMarker} 不足以继续判断。`],
    forbidden: ['不要重复检索同一个 handle。'],
    usage: ['传 handleId 和 reason；按需传 maxChars。'],
    examples: ['取回消息：retrieve_chat_context({ handleId: "message:12", reason: "need prior requirement" })。'],
    notes: ['可取回历史会话或工具结果 payload。'],
  }),
  schema: retrieveChatContextSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.conversation) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '上下文检索服务不可用。')
    }

    return ctx.conversation.retrieveContextPayload({
      sessionId: ctx.sessionId,
      handleId: input.handleId,
      reason: input.reason,
      maxChars: toNullable(input.maxChars),
    })
  },
}
const contextRetrievalTools = {
  retrieve_chat_context: retrieveChatContext,
  search_conversation_history: searchConversationHistory,
  read_evidence: readEvidence,
  read_tool_payload: readToolPayload,
  search_terminal_output: searchTerminalOutput,
}

export { contextRetrievalTools }
