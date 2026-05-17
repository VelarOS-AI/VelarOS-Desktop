import type { ModelMessage } from 'ai'

import { AppError } from '@velaros/core/error'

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
  phase: 'stream' | 'query'
  turn: Nullable<number>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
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
    ...(toolCallId ? { toolCallId } : {}),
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
      if (!Array.isArray(message.content)) {
        return
      }

      const content = message.content as unknown[]
      content.forEach((part) => {
        if (!isRecord(part) || part.type !== 'tool-call') {
          return
        }

        const toolCallId = readString(part.toolCallId)
        const toolName = readString(part.toolName)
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

    if (!Array.isArray(message.content)) {
      addIssue(issues, messageIndex, role, 'tool 消息 content 必须是 tool-result 数组')
      return
    }

    if (!message.content.length) {
      addIssue(issues, messageIndex, role, 'tool 消息不能为空')
      return
    }

    if (!pendingToolCalls.size) {
      addIssue(issues, messageIndex, role, '发现没有对应 assistant tool-call 的孤儿 tool-result')
    }

    const content = message.content as unknown[]
    content.forEach((part) => {
      if (!isRecord(part) || part.type !== 'tool-result') {
        addIssue(issues, messageIndex, role, 'tool 消息只能包含 tool-result')
        return
      }

      const toolCallId = readString(part.toolCallId)
      const toolName = readString(part.toolName)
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
    valid: !issues.length,
    issues,
  }
}

export function assertValidModelHistory(
  history: ModelMessage[],
  options: AssertValidModelHistoryOptions
): void {
  const validation = validateModelHistory(history)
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
