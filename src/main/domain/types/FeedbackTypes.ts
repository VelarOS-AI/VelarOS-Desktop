import type { OperationContext } from '@velaros-ai/velaros/kernel'

export interface FeedbackEvidenceTextEntry {
  readonly path: string
  readonly content: string
}

export interface FeedbackEvidencePackageReport {
  readonly files: ReadonlyArray<{
    readonly path: string
    readonly sizeBytes: number
  }>
  readonly redactionCount: number
  readonly excludedFileCount: number
}

export interface SanitizedFeedbackEvidencePackage {
  readonly name: 'velaros-feedback-evidence.zip'
  readonly mediaType: 'application/zip'
  readonly bytes: Uint8Array
  readonly report: FeedbackEvidencePackageReport
}

export interface RedactionResult {
  readonly text: string
  readonly count: number
}

export interface AgentFeedbackContext {
  signal: AbortSignal
  confirm(message: string, signal: AbortSignal): Promise<void>
  recordEffect: OperationContext['recordEffect']
}

export interface AgentFeedbackApi {
  submit(
    input: { message: string },
    context: AgentFeedbackContext
  ): Promise<{ submitted: true; id: string }>
}
