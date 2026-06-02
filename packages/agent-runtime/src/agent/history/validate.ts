import type { ModelMessage } from 'ai'

import { AppError } from '@velaros/core/error'
import { coerceTrimmedString, isRecord } from '@velaros/core/utils/unknownJsonRecord'

interface ToolCallReference {
  messageIndex: number
  toolName: string
}

export interface ModelHistoryValidationIssue {
  messageIndex: number
  role: string
  message: string
  toolCallId?: string
}

export interface ModelHistoryValidationResult {
  valid: boolean
  issues: ModelHistoryValidationIssue[]
}

export interface AssertValidModelHistoryOptions {
  phase: 'stream' | 'query' | 'compile'
  turn: Nullable<number>
}

function addIssue(
  issues: ModelHistoryValidationIssue[],
  messageIndex: number,
  role: string,
  message: string,
  toolCallId?: string
): void {
  issues.push({
    messageIndex,
    role,
    message,
    toolCallId: toOptional(toolCallId),
  })
}

function formatMessagePosition(messageIndex: number): string {
  return `第 ${messageIndex + 1} 条消息`
}

function formatIssue(issue: ModelHistoryValidationIssue): string {
  const suffix = issue.toolCallId ? `（toolCallId: ${issue.toolCallId}）` : ''
  return `${formatMessagePosition(issue.messageIndex)} ${issue.role}: ${issue.message}${suffix}`
}

export function validateModelHistory(
  history: ModelMessage[]
): ModelHistoryValidationResult {
  const issues: ModelHistoryValidationIssue[] = []
  const pendingToolCalls = new Map<string, ToolCallReference>()
  const seenToolCallIds = new Set<string>()
  const seenToolResultIds = new Set<string>()

  const closePendingBefore = (messageIndex: number, role: string): void => {
    if (!pendingToolCalls.size) {
      return
    }

    for (const [toolCallId, reference] of pendingToolCalls) {
      addIssue(
        issues,
        messageIndex,
        role,
        `${formatMessagePosition(reference.messageIndex)} 的 tool-call 缺少紧随其后的 tool-result`,
        toolCallId
      )
    }
    pendingToolCalls.clear()
  }

  history.forEach((message, messageIndex) => {
    const role = message.role

    if (role !== 'tool') {
      closePendingBefore(messageIndex, role)
    }

    if (role === 'assistant') {
      if (!isArray(message.content)) {
        return
      }

      const content: unknown[] = message.content
      content.forEach((part) => {
        if (!isRecord(part) || part.type !== 'tool-call') {
          return
        }

        const toolCallId = coerceTrimmedString(part.toolCallId)
        const toolName = coerceTrimmedString(part.toolName)
        if (!toolCallId) {
          addIssue(issues, messageIndex, role, 'tool-call 缺少 toolCallId')
          return
        }

        if (!toolName) {
          addIssue(issues, messageIndex, role, 'tool-call 缺少 toolName', toolCallId)
        }

        if (seenToolCallIds.has(toolCallId)) {
          addIssue(issues, messageIndex, role, '重复 replay 同一个 tool-call', toolCallId)
          return
        }

        seenToolCallIds.add(toolCallId)
        pendingToolCalls.set(toolCallId, { messageIndex, toolName })
      })
      return
    }

    if (role !== 'tool') {
      return
    }

    if (!isArray(message.content)) {
      addIssue(issues, messageIndex, role, 'tool 消息 content 必须是 tool-result 数组')
      return
    }

    if (message.content.isEmpty) {
      addIssue(issues, messageIndex, role, 'tool 消息不能为空')
      return
    }

    if (!pendingToolCalls.size) {
      addIssue(issues, messageIndex, role, '发现没有对应 assistant tool-call 的孤儿 tool-result')
    }

    const content: unknown[] = message.content
    content.forEach((part) => {
      if (!isRecord(part) || part.type !== 'tool-result') {
        addIssue(issues, messageIndex, role, 'tool 消息只能包含 tool-result')
        return
      }

      const toolCallId = coerceTrimmedString(part.toolCallId)
      const toolName = coerceTrimmedString(part.toolName)
      if (!toolCallId) {
        addIssue(issues, messageIndex, role, 'tool-result 缺少 toolCallId')
        return
      }

      if (!toolName) {
        addIssue(issues, messageIndex, role, 'tool-result 缺少 toolName', toolCallId)
      }

      if (seenToolResultIds.has(toolCallId)) {
        addIssue(issues, messageIndex, role, '重复 replay 同一个 tool-result', toolCallId)
        return
      }

      seenToolResultIds.add(toolCallId)
      const pendingToolCall = pendingToolCalls.get(toolCallId)
      if (!pendingToolCall) {
        addIssue(issues, messageIndex, role, 'tool-result 没有匹配的待处理 tool-call', toolCallId)
        return
      }

      if (toolName && pendingToolCall.toolName && toolName !== pendingToolCall.toolName) {
        addIssue(
          issues,
          messageIndex,
          role,
          `tool-result 的 toolName 与 tool-call 不一致，应为 ${pendingToolCall.toolName}`,
          toolCallId
        )
      }

      pendingToolCalls.delete(toolCallId)
    })
  })

  if (pendingToolCalls.size) {
    const lastIndex = Math.max(history.length - 1, 0)
    for (const [toolCallId, reference] of pendingToolCalls) {
      addIssue(
        issues,
        lastIndex,
        history[lastIndex]?.role ?? 'unknown',
        `${formatMessagePosition(reference.messageIndex)} 的 tool-call 到历史末尾仍缺少 tool-result`,
        toolCallId
      )
    }
  }

  return {
    valid: issues.isEmpty,
    issues,
  }
}

export function assertValidModelHistory(
  history: ModelMessage[],
  options: AssertValidModelHistoryOptions
): void {
  const validation = validateModelHistory(history)
  const lastMessage = history.at(-1)
  if (lastMessage?.role === 'assistant' || lastMessage?.role === 'system') {
    validation.issues.push({
      messageIndex: history.length - 1,
      role: lastMessage.role,
      message:
        '模型请求历史不能以 assistant/system 消息收尾；内部续跑提醒必须作为 user/tool 后续输入发送，避免触发 provider assistant prefill 错误',
    })
    validation.valid = false
  }

  if (validation.valid) {
    return
  }

  const issueSummary = validation.issues.slice(0, 5).map(formatIssue).join('；')
  const hiddenCount = Math.max(validation.issues.length - 5, 0)
  const hiddenSuffix = hiddenCount ? `；另有 ${hiddenCount} 个问题` : ''
  throw new AppError(
    'VALIDATION',
    `模型上下文本地校验失败，已取消发送请求：${issueSummary}${hiddenSuffix}`,
    undefined,
    {
      phase: options.phase,
      turn: options.turn,
      issueCount: validation.issues.length,
      issues: validation.issues.slice(0, 20),
    }
  )
}
export { assertValidModelHistory as assertValidModelHistoryForProvider }
export { validateModelHistory as validateModelHistoryForProvider }
