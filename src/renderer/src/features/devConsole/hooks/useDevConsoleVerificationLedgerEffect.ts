import { type MutableRefObject,useEffect } from 'react'

import type { SelfIterationRunRecord } from '@shared/types'
import type { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import type { SelfIterationVerificationEvidence } from '@/features/devConsole/selfIteration/selfIterationVerification'
import { summarizeVerificationEvidence } from '@/features/devConsole/selfIteration/selfIterationVerification'
import { rendererIpc } from '@/ipc'

export interface UseDevConsoleVerificationLedgerEffectInput {
  activeSelfRun: Nullable<SelfIterationRunRecord>
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  recordedVerificationTraceIdsRef: MutableRefObject<Set<string>>
  selfIteration: Pick<ReturnType<typeof useSelfIterationLedger>, 'refresh'>
}

/** Mirrors the latest workspace verification trace into the self-iteration ledger once per trace id. */
export function useDevConsoleVerificationLedgerEffect(
  input: UseDevConsoleVerificationLedgerEffectInput,
): void {
  const {
    activeSelfRun,
    latestVerification,
    latestVerificationFailed,
    recordedVerificationTraceIdsRef,
    selfIteration,
  } = input

  useEffect(() => {
    if (!activeSelfRun || !latestVerification) {
      return
    }
    if (recordedVerificationTraceIdsRef.current.has(latestVerification.traceId)) {
      return
    }

    recordedVerificationTraceIdsRef.current.add(latestVerification.traceId)
    void rendererIpc.selfIteration.appendSelfIterationEvent({
        runId: activeSelfRun.id,
        kind: latestVerificationFailed ? 'error' : 'verification',
        title: latestVerificationFailed ? 'Verification failed' : 'Verification passed',
        summary: summarizeVerificationEvidence(latestVerification),
        payload: {
          traceId: latestVerification.traceId,
          toolCallId: latestVerification.toolCallId,
          toolName: latestVerification.toolName,
          command: latestVerification.command,
          cwd: latestVerification.cwd,
          exitCode: latestVerification.exitCode,
          signal: latestVerification.signal,
          durationMs: latestVerification.durationMs,
          timedOut: latestVerification.timedOut,
          success: latestVerification.success,
          verificationKind: latestVerification.verificationKind,
          verificationStatus: latestVerification.verificationStatus,
          issues: latestVerification.issues,
          error: latestVerification.error,
        },
      })
      .then(() => {
        void selfIteration.refresh()
      })
      .catch(() => null)
  }, [activeSelfRun, latestVerification, latestVerificationFailed, selfIteration])
}
