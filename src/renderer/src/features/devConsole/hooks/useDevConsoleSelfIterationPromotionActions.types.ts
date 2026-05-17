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
import type { I18nContextValue } from '@/i18n'

export type WaitForSelfIterationTargetReady = (opts: {
  includeConsole: boolean
  includeDom: boolean
  includeScreenshot: boolean
  timeoutMs: number
}) => Promise<Nullable<SelfIterationTargetRuntimeSnapshot>>

export interface UseDevConsoleSelfIterationPromotionActionsInput {
  mergeDevConsole: SetState<DevConsoleLocalStateSnapshot>
  sessionId: string
  draftObjective: string
  targetCommand: string
  lockedWorkspaceRoot: Nullable<string>
  activeSelfRun: Nullable<SelfIterationRunRecord>
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  ledgerSnapshot: Nullable<SelfIterationSnapshot>
  targetDiagnostic: Nullable<SelfIterationTargetDiagnostic>
  targetRuntimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
  selfTarget: {
    refresh: () => Promise<Nullable<SelfIterationTargetDiagnostic>>
    stop: (force?: boolean) => Promise<Nullable<SelfIterationTargetProcessState>>
    start: (
      command?: string,
      options?: { runId?: string; objective?: string; useWorktree?: boolean }
    ) => Promise<Nullable<SelfIterationTargetProcessState>>
  }
  targetInspection: { waitForReady: WaitForSelfIterationTargetReady }
  workspaceLock: { ensureActiveRoot: (path: string) => Promise<void> }
  selfIteration: {
    ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
    appendEvent: (
      input: Omit<SelfIterationEventRecord, 'id' | 'createdAt' | 'runId'>
    ) => Promise<Nullable<SelfIterationEventRecord>>
  }
  t: I18nContextValue['t']
  tLatest: MutableRefObject<I18nContextValue['t']>
  messageLatest: MutableRefObject<GlobalMessageApi>
  hostRestartRequest: Nullable<SelfIterationHostRestartRequest>
  promotionMergeHandledForKey: Nullable<string>
  latestPromotionIntent: Nullable<LatestAssistantPromotionIntent>
  promotionIntentMergeBaseEligible: boolean
  targetWorkspaceMode?: string
  finishSupervisorLoop: (
    plan: SelfIterationSupervisorLoopPlan,
    status: 'completed' | 'stopped' | 'failed',
    reason: string
  ) => Promise<void>
  supervisorLoopIsActive: boolean
  currentSupervisorLoopPlan: Nullable<SelfIterationSupervisorLoopPlan>
}
