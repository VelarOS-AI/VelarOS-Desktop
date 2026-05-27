import { z } from 'zod'

import { DynamicHandlesMarker, PinnedEvidenceMarker } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

const searchConversationHistorySchema = z.object({
  query: z
    .string()
    .min(1)
    .max(240)
    .describe(
      'Focused search query for older visible conversation turns. Use file names, errors, decisions, or user intent keywords.'
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Maximum matching messages to return. Default 8.'),
  maxChars: z
    .number()
    .int()
    .min(1_000)
    .max(30_000)
    .optional()
    .describe('Maximum characters per returned snippet. Default 8000; keep this bounded.'),
})

const readEvidenceSchema = z.object({
  evidenceId: z
    .string()
    .min(1)
    .describe('Evidence id from the Context OS debug view or pinned evidence block.'),
  maxChars: z
    .number()
    .int()
    .min(1_000)
    .max(30_000)
    .optional()
    .describe('Maximum evidence excerpt characters to return. Default 8000.'),
})

const readToolPayloadSchema = z.object({
  toolCallId: z
    .string()
    .min(1)
    .describe('Tool call id whose saved payload should be read, without the tool: prefix.'),
  reason: z
    .string()
    .min(1)
    .max(240)
    .describe('Why this saved tool payload is needed now. Keep it specific.'),
  maxChars: z
    .number()
    .int()
    .min(1_000)
    .max(30_000)
    .optional()
    .describe('Maximum characters to return. Default 8000; use more only for a focused need.'),
})

const searchTerminalOutputSchema = z.object({
  query: z
    .string()
    .min(1)
    .max(240)
    .describe(
      'Focused search query for saved internal terminal logs. Use error text, command names, or file paths.'
    ),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Maximum matching log snippets to return. Default 8.'),
  maxChars: z
    .number()
    .int()
    .min(1_000)
    .max(30_000)
    .optional()
    .describe('Maximum characters per log read before snippet extraction. Default 8000.'),
})

const retrieveChatContextSchema = z.object({
  handleId: z.string().min(1).describe(
    // 直接引用注入侧 marker 常量，确保 schema describe 跟实际产物里看到的字面量一致。
    `${DynamicHandlesMarker} 段里展示的动态上下文句柄，例如 message:12 或 tool:call_abc。`
  ),
  reason: z
    .string()
    .min(1)
    .max(240)
    .describe('Why this compacted context is needed now. Keep it specific.'),
  maxChars: z
    .number()
    .int()
    .min(1_000)
    .max(30_000)
    .optional()
    .describe('Maximum characters to return. Default 8000; use more only for a focused need.'),
})

type SearchConversationHistoryInput = z.infer<typeof searchConversationHistorySchema>
type ReadEvidenceInput = z.infer<typeof readEvidenceSchema>
type ReadToolPayloadInput = z.infer<typeof readToolPayloadSchema>
type SearchTerminalOutputInput = z.infer<typeof searchTerminalOutputSchema>
type RetrieveChatContextInput = z.infer<typeof retrieveChatContextSchema>

const searchConversationHistory: VelaTool<SearchConversationHistoryInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '搜索较早的可见聊天记录，只返回匹配消息摘要和 message handle。不要用它读取工作区当前文件内容。',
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
    description:
      '读取 Context OS evidence ledger 中的证据记录。若 evidence 标记为 stale/reread-required，必须重新读取工作区文件后再用于修改。',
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
    description:
      '按 toolCallId 读取保存的工具 payload。用于当前摘要不足时读取历史工具结果；不要重复读取同一 payload。',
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
    description:
      '搜索已保存的内部终端日志片段。只覆盖 VelarOS 记录的安全日志引用；工作区当前状态仍要用工作区工具确认。',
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
    description: `按需取回已压缩的历史会话或工具结果 payload。只在 ${DynamicHandlesMarker} 摘要与 ${PinnedEvidenceMarker} 不足时调用；不要重复检索同一个 handle。`,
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

export {
  readEvidence,
  readToolPayload,
  retrieveChatContext,
  searchConversationHistory,
  searchTerminalOutput,
}
