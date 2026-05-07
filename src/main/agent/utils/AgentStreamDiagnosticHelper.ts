import type { TextStreamPart, ToolSet } from 'ai'
import { AgentRawStreamTextExtractor } from './AgentRawStreamTextExtractor'
import { AgentStreamDiagnosticRecorder } from './AgentStreamDiagnosticRecorder'
import type {
  StreamDiagnostics,
  StreamDiagnosticsSummary,
} from './AgentStreamDiagnosticTypes'

class AgentStreamDiagnosticHelper {
  constructor(
    private readonly recorder = new AgentStreamDiagnosticRecorder(),
    private readonly textExtractor = new AgentRawStreamTextExtractor(),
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

export { AgentStreamDiagnosticHelper }
export type {
  StreamDiagnostics,
  StreamDiagnosticsSummary,
  StreamRawChunkDiagnostic,
} from './AgentStreamDiagnosticTypes'
