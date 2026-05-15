import type { ModelMessage } from 'ai'

import type {
  MemoryRecord,
  MemoryUpsertInput,
  WorkspaceVerificationPlan,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'

interface CodingSessionMemoryCandidate {
  changedPaths: string[]
  inspectedAfterLatestEdit: boolean
  verifiedAfterLatestEdit: boolean
  verificationStatus: WorkspaceVerificationStatus | null
  verificationNotes: string[]
}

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

type CodingMemoryCandidateReviewReason =
  | 'latest_edit_not_inspected'
  | 'latest_edit_not_verified'
  | 'verification_not_passed'
  | 'low_confidence'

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
  CodingMemoryCandidateReviewReason,
  CodingSessionMemoryCandidate,
  CodingStrategySnapshot,
}
