import { type MutableRefObject,useEffect } from 'react'

import type { DevWorkbenchRunRecord } from '@shared/types'
import type { DevWorkbenchVerificationEvidence } from '@/features/devWorkbench/devWorkbench/devWorkbenchVerification'
import { summarizeVerificationEvidence } from '@/features/devWorkbench/devWorkbench/devWorkbenchVerification'
import type { useDevWorkbenchLedger } from '@/features/devWorkbench/hooks/useDevWorkbenchLedger'
import { rendererIpc } from '@/ipc'

export interface UseDevWorkbenchVerificationLedgerEffectInput {
  activeSelfRun: Nullable<DevWorkbenchRunRecord>
  latestVerification: Nullable<DevWorkbenchVerificationEvidence>
  latestVerificationFailed: boolean
  recordedVerificationTraceIdsRef: MutableRefObject<Set<string>>
  devWorkbench: Pick<ReturnType<typeof useDevWorkbenchLedger>, 'refresh'>
}

/** 按追踪标识把最新工作区验证追踪同步到开发工作台账本，每个标识只同步一次。 */
export function useDevWorkbenchVerificationLedgerEffect(
  input: UseDevWorkbenchVerificationLedgerEffectInput,
): void {
  const {
    activeSelfRun,
    latestVerification,
    latestVerificationFailed,
    recordedVerificationTraceIdsRef,
    devWorkbench,
  } = input

  useEffect(() => {
    if (!activeSelfRun || !latestVerification) {
      return
    }
    if (recordedVerificationTraceIdsRef.current.has(latestVerification.traceId)) {
      return
    }

    recordedVerificationTraceIdsRef.current.add(latestVerification.traceId)
    void rendererIpc.devWorkbench.appendDevWorkbenchEvent({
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
        void devWorkbench.refresh()
      })
      .catch(() => null)
  }, [activeSelfRun, latestVerification, latestVerificationFailed, devWorkbench])
}
