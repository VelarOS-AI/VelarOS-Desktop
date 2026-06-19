import { AppError } from '@velaros/core/error'

export interface ProviderToolInputDraft {
  id: string
  toolName: string
  inputText: string
  inputEnded: boolean
}

export function buildToolInputReadyMetadata(inputText: string): Record<string, unknown> {
  return {
    phase: 'tool-input-ready',
    inputChars: inputText.length,
    streamedInput: true,
  }
}

export function buildToolInputProtocolError(input: {
  reason: string
  toolCallId: string
  model: string
  turn?: LooseOptional<number>
  toolName?: LooseOptional<string>
  finalToolName?: LooseOptional<string>
}): AppError {
  const context: Record<string, unknown> = {
    source: 'stream-tool-input',
    reason: input.reason,
    model: input.model,
    toolCallId: input.toolCallId,
  }
  if (isPresent(input.turn)) context.turn = input.turn
  if (input.toolName) context.toolName = input.toolName
  if (input.finalToolName) context.finalToolName = input.finalToolName

  return new AppError(
    'MODEL_STREAM_INTERRUPTED',
    '模型流工具参数片段顺序异常，已中止本轮请求。',
    undefined,
    context
  )
}

export function takeProviderToolInputDraftForFinalCall(
  drafts: Map<string, ProviderToolInputDraft>,
  input: {
    toolCallId: string
    toolName: string
    model: string
    turn?: LooseOptional<number>
  }
): Nullable<ProviderToolInputDraft> {
  const draft = drafts.get(input.toolCallId)
  if (!draft) return null

  if (draft.toolName !== input.toolName) {
    throw buildToolInputProtocolError({
      reason: 'tool_input_name_mismatch',
      toolCallId: input.toolCallId,
      toolName: draft.toolName,
      finalToolName: input.toolName,
      model: input.model,
      turn: input.turn,
    })
  }

  drafts.delete(input.toolCallId)
  return draft
}

type ProviderToolInputPartLike =
  | { type: 'tool-input-start'; id: string; toolName: string }
  | { type: 'tool-input-delta'; id: string; delta: string }
  | { type: 'tool-input-end'; id: string }

export function applyProviderToolInputStreamPart(
  part: { type: string },
  drafts: Map<string, ProviderToolInputDraft>,
  options: {
    model: string
    turn?: LooseOptional<number>
    markVisibleOutput: () => void
    resolveToolName: (toolName: string) => string
  }
): boolean {
  switch (part.type) {
    case 'tool-input-start': {
      const inputPart = part as Extract<
        ProviderToolInputPartLike,
        { type: 'tool-input-start' }
      >
      if (drafts.has(inputPart.id)) {
        throw buildToolInputProtocolError({
          reason: 'duplicate_tool_input_start',
          toolCallId: inputPart.id,
          toolName: inputPart.toolName,
          model: options.model,
          turn: options.turn,
        })
      }
      options.markVisibleOutput()
      drafts.set(inputPart.id, {
        id: inputPart.id,
        toolName: options.resolveToolName(inputPart.toolName),
        inputText: '',
        inputEnded: false,
      })
      return true
    }
    case 'tool-input-delta': {
      const inputPart = part as Extract<
        ProviderToolInputPartLike,
        { type: 'tool-input-delta' }
      >
      options.markVisibleOutput()
      const draft = drafts.get(inputPart.id)
      if (!draft) {
        throw buildToolInputProtocolError({
          reason: 'tool_input_delta_before_start',
          toolCallId: inputPart.id,
          model: options.model,
          turn: options.turn,
        })
      }
      if (draft.inputEnded) {
        throw buildToolInputProtocolError({
          reason: 'tool_input_delta_after_end',
          toolCallId: inputPart.id,
          toolName: draft.toolName,
          model: options.model,
          turn: options.turn,
        })
      }
      draft.inputText += inputPart.delta
      return true
    }
    case 'tool-input-end': {
      const inputPart = part as Extract<
        ProviderToolInputPartLike,
        { type: 'tool-input-end' }
      >
      const draft = drafts.get(inputPart.id)
      if (!draft) {
        throw buildToolInputProtocolError({
          reason: 'tool_input_end_before_start',
          toolCallId: inputPart.id,
          model: options.model,
          turn: options.turn,
        })
      }
      if (draft.inputEnded) {
        throw buildToolInputProtocolError({
          reason: 'duplicate_tool_input_end',
          toolCallId: inputPart.id,
          toolName: draft.toolName,
          model: options.model,
          turn: options.turn,
        })
      }
      draft.inputEnded = true
      options.markVisibleOutput()
      return true
    }
    default:
      return false
  }
}
