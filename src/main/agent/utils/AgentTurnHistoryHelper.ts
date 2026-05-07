import type { ModelMessage } from 'ai'
import { compactToolInputForModel } from '@shared/utils/toolResultSerialization'
import type { ToolExecutor } from '../ToolExecutor'
import { agentToolResultHelper } from './AgentToolResultHelper'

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

class AgentTurnHistoryHelper {
  async appendToolResultsToHistory(
    history: ModelMessage[],
    executor: ToolExecutor
  ): Promise<void> {
    const toolResults = await executor.collectAll()
    history.push({
      role: 'tool',
      content: toolResults.map((result) => ({
        type: 'tool-result' as const,
        toolCallId: result.toolCallId,
        toolName: result.toolName,
        output: result.error
          ? { type: 'error-text' as const, value: result.error }
          : {
              type: 'text' as const,
              value: agentToolResultHelper.serializeForModel(result.result ?? null),
            },
      })),
    })

    const terminalError = executor.getTerminalError()
    if (terminalError) {
      throw terminalError
    }
  }

  appendAssistantMessage(history: ModelMessage[], assistantContent: AssistantContentPart[]): void {
    const modelContent: AssistantModelContentPart[] = []

    assistantContent.forEach((part) => {
      if (part.type === 'text') {
        if (part.replayable === false) {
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

    if (!modelContent.length) {
      return
    }

    history.push({
      role: 'assistant',
      content: modelContent,
    })
  }

  toAssistantRawContent(assistantContent: AssistantContentPart[]): AssistantRawContentPart[] {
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

export { AgentTurnHistoryHelper }
