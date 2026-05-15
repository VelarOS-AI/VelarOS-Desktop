import type { TextStreamPart, ToolSet } from 'ai'

import { RawStreamText } from './raw-text'
import { StreamDiagnosticRecorder } from './recorder'
import type {
  StreamDiagnostics,
  StreamDiagnosticsSummary,
} from './types'

class StreamDiagnosticsHelper {
  constructor(
    private readonly recorder = new StreamDiagnosticRecorder(),
    private readonly textExtractor = new RawStreamText(),
  ) {}

  createStreamDiagnostics(): StreamDiagnostics {
    return this.recorder.createStreamDiagnostics()
  }

  recordStreamPartDiagnostics(diagnostics: StreamDiagnostics, part: TextStreamPart<ToolSet>): void {
    this.recorder.recordStreamPartDiagnostics(diagnostics, part)
  }

  buildNonDisplayableResponseMessage(
    diagnostics: StreamDiagnostics,
    locale: 'zh-CN' | 'en-US' = 'zh-CN'
  ): string {
    return this.recorder.buildNonDisplayableResponseMessage(diagnostics, locale)
  }

  summarizeStreamDiagnostics(diagnostics: StreamDiagnostics): StreamDiagnosticsSummary {
    return this.recorder.summarizeStreamDiagnostics(diagnostics)
  }

  extractReasoningDeltaFromRawChunk(rawValue: unknown): string {
    return this.textExtractor.extractReasoningDeltaFromRawChunk(rawValue)
  }

  extractVisibleTextFromRawChunk(rawValue: unknown): string {
    return this.textExtractor.extractVisibleTextFromRawChunk(rawValue)
  }
}

export { StreamDiagnosticsHelper }
export type {
  StreamDiagnostics,
  StreamDiagnosticsSummary,
  StreamRawChunkDiagnostic,
} from './types'
export { StreamDiagnosticsHelper as AgentStreamDiagnosticHelper }
