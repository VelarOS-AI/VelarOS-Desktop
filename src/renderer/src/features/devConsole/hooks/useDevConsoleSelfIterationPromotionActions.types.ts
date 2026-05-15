import type { MutableRefObject } from 'react'

import type {
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetProcessState,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import type { SetState } from '@hooks/ahooks'
import type { GlobalMessageApi } from '@/contexts/GlobalMessageContext'
import type { DevConsoleLocalStateSnapshot } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import type { LatestAssistantPromotionIntent } from '@/features/devConsole/models/devConsolePagePromotionMessages'
import type { SelfIterationHostRestartRequest } from '@/features/devConsole/selfIteration/selfIterationHostRestart'
import type { SelfIterationSupervisorLoopPlan } from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'
import type { SelfIterationVerificationEvidence } from '@/features/devConsole/selfIteration/selfIterationVerification'
import type { I18nContextValue } from '@/i18n/core/i18n.shared'

export type WaitForSelfIterationTargetReady = (opts: {
  includeConsole: boolean
  includeDom: boolean
  includeScreenshot: boolean
  timeoutMs: number
}) => Promise<SelfIterationTargetRuntimeSnapshot | null>

export interface UseDevConsoleSelfIterationPromotionActionsInput {
  mergeDevConsole: SetState<DevConsoleLocalStateSnapshot>
  sessionId: string
  draftObjective: string
  targetCommand: string
  lockedWorkspaceRoot: string | null
  activeSelfRun: SelfIterationRunRecord | null
  latestVerification: SelfIterationVerificationEvidence | null
  latestVerificationFailed: boolean
  ledgerSnapshot: SelfIterationSnapshot | null
  targetDiagnostic: SelfIterationTargetDiagnostic | null
  targetRuntimeSnapshot: SelfIterationTargetRuntimeSnapshot | null
  selfTarget: {
    refresh: () => Promise<SelfIterationTargetDiagnostic | null>
    stop: (force?: boolean) => Promise<SelfIterationTargetProcessState | null>
    start: (
      command?: string,
      options?: { runId?: string; objective?: string; useWorktree?: boolean }
    ) => Promise<SelfIterationTargetProcessState | null>
  }
  targetInspection: { waitForReady: WaitForSelfIterationTargetReady }
  workspaceLock: { ensureActiveRoot: (path: string) => Promise<void> }
  selfIteration: {
    ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
    appendEvent: (
      input: Omit<SelfIterationEventRecord, 'id' | 'createdAt' | 'runId'>
    ) => Promise<SelfIterationEventRecord | null>
  }
  t: I18nContextValue['t']
  tLatest: MutableRefObject<I18nContextValue['t']>
  messageLatest: MutableRefObject<GlobalMessageApi>
  hostRestartRequest: SelfIterationHostRestartRequest | null
  promotionMergeHandledForKey: string | null
  latestPromotionIntent: LatestAssistantPromotionIntent | null
  promotionIntentMergeBaseEligible: boolean
  targetWorkspaceMode: string | undefined
  finishSupervisorLoop: (
    plan: SelfIterationSupervisorLoopPlan,
    status: 'completed' | 'stopped' | 'failed',
    reason: string
  ) => Promise<void>
  supervisorLoopIsActive: boolean
  currentSupervisorLoopPlan: SelfIterationSupervisorLoopPlan | null
}
