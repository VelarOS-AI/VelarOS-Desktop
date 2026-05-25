import type { ModelMessage } from 'ai'

import { compactToolInputForModel } from '@velaros/core/utils/toolResultSerialization'

import { agentToolResultHelper } from '../tool-result'

interface AgentTurnToolResult {
  toolCallId: string
  toolName: string
  args?: Record<string, unknown>
  result?: unknown
  error?: LooseOptional<string>
  modelImage?: {
    data: string
    mediaType: string
  }
}

interface AgentTurnToolExecutor {
  collectAll(): Promise<AgentTurnToolResult[]>
  getTerminalError(): unknown
}

export interface AssistantContentPart {
  type: 'text' | 'reasoning' | 'tool-call'
  text?: string
  toolCallId?: string
  toolName?: string
  input?: Record<string, unknown>
  replayable?: boolean
}

type AssistantModelContentPart =
  | { type: 'text'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: Record<string, unknown> }

type AssistantRawContentPart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: Record<string, unknown> }

/**
 * TurnHistory — 把单轮 turn 的产物落到 ModelMessage history。
 *
 * 分两类写回：
 * - assistant 消息：保留 text 与 tool-call，剔除 reasoning（reasoning 仅给 UI 展示，
 *   重放给模型会引发某些 provider 的 schema 冲突），且 `replayable === false` 的文本
 *   （如自动注入的提示）不会进入历史。
 * - tool 消息：从 ToolExecutor 收齐所有结果后批量写入；遇到 terminalError 立即抛出，
 *   终止当前 query/stream loop，由上层决定是否清洗后重试。
 *
 * 注意：当前轮工具执行使用原始 input；写入 replay history 时只压缩超大字段值，
 * 不能破坏模型传入对象的结构。
 */
class TurnHistory {
  public async appendToolResultsToHistory(
    history: ModelMessage[],
    executor: AgentTurnToolExecutor
  ): Promise<void> {
    const toolResults = await executor.collectAll()
    const latestModelImageToolCallId = [...toolResults]
      .reverse()
      .find((result) => !!result.modelImage)?.toolCallId
    history.push({
      role: 'tool',
      content: toolResults.map((result) => ({
        type: 'tool-result' as const,
        toolCallId: result.toolCallId,
        toolName: result.toolName,
        output: result.error
          ? {
              type: 'error-text' as const,
              value: agentToolResultHelper.serializeForModel(
                toNullable(result.result) ?? {
                  error: 'tool_execution_failed',
                  reason: result.error,
                  toolName: result.toolName,
                },
                result.args
              ),
            }
          : result.modelImage && result.toolCallId === latestModelImageToolCallId
            ? {
                type: 'content' as const,
                value: [
                  {
                    type: 'text' as const,
                    text: agentToolResultHelper.serializeForModel(
                      toNullable(result.result),
                      result.args
                    ),
                  },
                  {
                    type: 'image-data' as const,
                    data: result.modelImage.data,
                    mediaType: result.modelImage.mediaType,
                  },
                ],
              }
            : {
                type: 'text' as const,
                value: agentToolResultHelper.serializeForModel(
                  toNullable(result.result),
                  result.args
                ),
              },
      })),
    })

    const terminalError = executor.getTerminalError()
    if (terminalError) {
      throw terminalError
    }
  }

  public appendAssistantMessage(
    history: ModelMessage[],
    assistantContent: AssistantContentPart[]
  ): void {
    const modelContent: AssistantModelContentPart[] = []

    assistantContent.forEach((part) => {
      if (part.type === 'text') {
        if (isFalse(part.replayable)) {
          return
        }
        modelContent.push({ type: 'text', text: part.text! })
        return
      }

      if (part.type === 'reasoning') {
        return
      }

      modelContent.push({
        type: 'tool-call',
        toolCallId: part.toolCallId!,
        toolName: part.toolName!,
        input: compactToolInputForModel(part.input!),
      })
    })

    if (modelContent.isEmpty) {
      return
    }

    history.push({
      role: 'assistant',
      content: modelContent,
    })
  }

  public toAssistantRawContent(
    assistantContent: AssistantContentPart[]
  ): AssistantRawContentPart[] {
    return assistantContent.map((part) => {
      if (part.type === 'text') {
        return { type: 'text', text: part.text ?? '' }
      }

      if (part.type === 'reasoning') {
        return { type: 'reasoning', text: part.text ?? '' }
      }

      return {
        type: 'tool-call',
        toolCallId: part.toolCallId ?? '',
        toolName: part.toolName ?? '',
        input: part.input ?? {},
      }
    })
  }
}

export { TurnHistory }
export type { AgentTurnToolExecutor, AgentTurnToolResult }
export { TurnHistory as AgentTurnHistoryHelper }
