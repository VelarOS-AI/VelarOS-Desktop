import type { ModelMessage } from 'ai'

import type { MemoryRecord, WorkspaceVerificationPlan } from '@velaros/core/types'

interface CodingContextOptions {
  initialMessages: ModelMessage[]
  workspaceRoot: string
  projectMemory?: LooseOptional<MemoryRecord>
  taskMemory?: LooseOptional<MemoryRecord>
  recentSessions?: MemoryRecord[]
  currentPaths?: string[]
  taskPathHints?: string[]
  structuralPaths?: string[]
  symbolHints?: string[]
  verificationPlan?: LooseOptional<WorkspaceVerificationPlan>
}

type BuildCodingRecallContextOptions = CodingContextOptions
type BuildCodingStrategyContextOptions = CodingContextOptions

interface BuildFailedVerificationRecoveryOptions extends CodingContextOptions {
  failedCommand: string
  failureStatus: 'failed' | 'timed-out'
  failureIssues?: string[]
}

interface CodingStrategySnapshot {
  focusPaths: string[]
  hintedSymbols: string[]
  structuralPaths: string[]
  validationCommands: string[]
  suggestedToolFlow: string[]
  verificationNote: Nullable<string>
}

export type {
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  BuildFailedVerificationRecoveryOptions,
  CodingContextOptions,
  CodingStrategySnapshot,
}
