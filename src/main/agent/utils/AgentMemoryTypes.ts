import type { ModelMessage } from 'ai'
import type {
  MemoryRecord,
  MemoryUpsertInput,
  WorkspaceVerificationPlan,
} from '@shared/types'
import type { CodingSessionMemoryCandidate } from '../CodingSessionTracker'

interface BuildCodingMemoryBundleOptions {
  initialMessages: ModelMessage[]
  history: ModelMessage[]
  candidate: CodingSessionMemoryCandidate
  workspaceRoot: string
  taskPathHints?: string[]
  structuralPaths?: string[]
  symbolHints?: string[]
  verificationPlan?: WorkspaceVerificationPlan | null
  existingProjectMemory?: MemoryRecord | null
  existingTaskMemory?: MemoryRecord | null
}

interface CodingMemoryBundle {
  sessionMemory: MemoryUpsertInput
  projectMemory: MemoryUpsertInput
  taskMemory: MemoryUpsertInput | null
}

interface CodingContextOptions {
  initialMessages: ModelMessage[]
  workspaceRoot: string
  projectMemory?: MemoryRecord | null
  taskMemory?: MemoryRecord | null
  recentSessions?: MemoryRecord[]
  currentPaths?: string[]
  taskPathHints?: string[]
  structuralPaths?: string[]
  symbolHints?: string[]
  verificationPlan?: WorkspaceVerificationPlan | null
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
  verificationNote: string | null
}

export type {
  BuildCodingMemoryBundleOptions,
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  BuildFailedVerificationRecoveryOptions,
  CodingContextOptions,
  CodingMemoryBundle,
  CodingStrategySnapshot,
}
