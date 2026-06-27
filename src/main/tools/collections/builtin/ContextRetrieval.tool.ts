import { DynamicHandlesMarker, PinnedEvidenceMarker } from '@velaros/agent-runtime'

import { defineVelaTool } from '../../ToolTypes'

import type { RecallContextInput } from './ContextRetrieval'
import { recallContextSchema } from './ContextRetrieval'

const recallContext = defineVelaTool<RecallContextInput>({
  name: 'recall_context',
  role: 'inspect',
  category: 'general',
  summary: '统一找回本会话之前见过的上下文。',
  outputInline: true,
  suitable: [
    '需要找回较早对话、压缩上下文、pinned evidence、历史工具 payload 或终端日志。',
    '看到动态上下文 handle、evidence id、tool call id 或 ctx-payload:* 引用后需要取回详情。',
  ],
  forbidden: [
    '不要用它读取工作区当前文件内容；当前状态必须用工作区工具重新确认。',
    '不要重复取回同一个 ref；摘要足够时直接继续。',
  ],
  usage: [
    '搜索未知内容时传 query，kind 默认 all，会同时查会话历史和终端日志。',
    '精确取回时传 ref + refKind + reason，例如 evidence、tool-payload、payload-ref 或 context-handle。',
  ],
  examples: [
    { query: "BASE_REVISION_MISMATCH", kind: "all" },
    { ref: "ev_123", refKind: "evidence", reason: "need pinned evidence" },
    { ref: "call_abc", refKind: "tool-payload", reason: "need full tool result" },
    { ref: "message:12", refKind: "context-handle", reason: "need prior requirement" },
  ],
  notes: [
    `优先阅读 ${PinnedEvidenceMarker}/${DynamicHandlesMarker} 摘要；不足时再取回详情。`,
    '返回的是历史上下文，不代表当前文件或终端状态。',
  ],
  schema: recallContextSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const conversation = ctx.conversation
    const maxChars = toNullable(input.maxChars)

    if (input.ref && input.refKind) {
      switch (input.refKind) {
        case 'evidence':
          return {
            kind: input.refKind,
            result: await conversation.readEvidence({
              sessionId: ctx.sessionId,
              evidenceId: input.ref,
              maxChars,
            }),
          }
        case 'tool-payload':
          return {
            kind: input.refKind,
            result: await conversation.readToolPayload({
              sessionId: ctx.sessionId,
              toolCallId: input.ref,
              jsonPath: input.jsonPath,
              reason: input.reason!,
              maxChars,
            }),
          }
        case 'payload-ref':
          return {
            kind: input.refKind,
            result: await conversation.readToolPayload({
              sessionId: ctx.sessionId,
              payloadRef: input.ref,
              jsonPath: input.jsonPath,
              reason: input.reason!,
              maxChars,
            }),
          }
        case 'context-handle':
          return {
            kind: input.refKind,
            result: await conversation.retrieveContextPayload({
              sessionId: ctx.sessionId,
              handleId: input.ref,
              reason: input.reason!,
              maxChars,
            }),
          }
      }
    }

    const query = input.query!.trim()
    const kind = input.kind ?? 'all'
    const maxResults = toNullable(input.maxResults)
    const results = []

    if (kind === 'all' || kind === 'conversation') {
      results.push({
        kind: 'conversation',
        result: await conversation.searchConversationHistory({
          sessionId: ctx.sessionId,
          query,
          maxResults,
          maxChars,
        }),
      })
    }

    if (kind === 'all' || kind === 'terminal') {
      results.push({
        kind: 'terminal',
        result: await conversation.searchTerminalOutput({
          sessionId: ctx.sessionId,
          query,
          maxResults,
          maxChars,
        }),
      })
    }

    return {
      kind,
      query,
      results,
    }
  },
})

const contextRetrievalTools = {
  recall_context: recallContext,
}

export { contextRetrievalTools }
