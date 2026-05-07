interface StreamRawChunkDiagnostic {
  type: string | null
  keys: string[]
  choiceCount: number | null
  deltaType: string | null
  deltaKeys: string[]
  contentBlockType: string | null
  contentBlockKeys: string[]
  messageStopReason: string | null
  messageModel: string | null
  messageContentCount: number | null
  messageUsageInputTokens: number | null
  messageUsageOutputTokens: number | null
  messageKeys: string[]
  messageContentTypes: string[]
  itemType: string | null
  itemKeys: string[]
}

interface StreamDiagnostics {
  totalChunks: number
  partTypes: Record<string, number>
  textDeltaChars: number
  reasoningDeltaChars: number
  rawVisibleChars: number
  rawReasoningChars: number
  toolCallCount: number
  finishReasons: string[]
  rawFinishReasons: string[]
  outputTokens: number | null
  reasoningTokens: number | null
  rawSamples: StreamRawChunkDiagnostic[]
}

type StreamDiagnosticsSummary = Omit<StreamDiagnostics, 'rawSamples'> & {
  rawSamples: StreamRawChunkDiagnostic[]
  rawSampleSummaries: string[]
}

export type {
  StreamDiagnostics,
  StreamDiagnosticsSummary,
  StreamRawChunkDiagnostic,
}
