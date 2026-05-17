import { type Dispatch, type SetStateAction,useEffect } from 'react'
import { rendererIpc } from '@/ipc'

import type { ChatRunStatus } from '@hooks/chat'
import {
  isFailedVerificationEvidence,
  type SelfIterationVerificationEvidence,
  summarizeVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'

import {
  type AutoRepairPlan,
  hasSelfIterationRunSettled,
  shouldSkipArmedAutoRepairPlan,
} from './selfIterationAutoRepair.shared'

interface UseSelfIterationAutoRepairReactiveEffectsOptions {
  plan: AutoRepairPlan | null
  setPlan: Dispatch<SetStateAction<AutoRepairPlan | null>>
  latestVerification: SelfIterationVerificationEvidence | null
  latestVerificationFailed: boolean
  isStreaming: boolean
  isBusy: boolean
  runtimeStatus: ChatRunStatus
  refreshLedger: () => Promise<void>
  dispatchAutoRepair: (
    currentPlan: AutoRepairPlan,
    evidence: SelfIterationVerificationEvidence
  ) => Promise<void>
}

/**
 * Wires verification timing to plan transitions: auto-dispatch, skip-when-passed, and repair completion logging.
 */
export function useSelfIterationAutoRepairReactiveEffects({
  plan,
  setPlan,
  latestVerification,
  latestVerificationFailed,
  isStreaming,
  isBusy,
  runtimeStatus,
  refreshLedger,
  dispatchAutoRepair,
}: UseSelfIterationAutoRepairReactiveEffectsOptions): void {
  useEffect(() => {
    if (
      !plan ||
      plan.status !== 'armed' ||
      !latestVerification ||
      !latestVerificationFailed ||
      isStreaming ||
      isBusy ||
      !hasSelfIterationRunSettled(runtimeStatus)
    ) {
      return
    }

    if (
      latestVerification.timestamp < plan.armedAt ||
      latestVerification.traceId === plan.sourceTraceId
    ) {
      return
    }

    void dispatchAutoRepair(plan, latestVerification)
  }, [
    dispatchAutoRepair,
    isBusy,
    isStreaming,
    latestVerification,
    latestVerificationFailed,
    plan,
    runtimeStatus,
  ])

  useEffect(() => {
    if (
      !shouldSkipArmedAutoRepairPlan({
        plan,
        latestVerification,
        latestVerificationFailed,
        runtimeStatus,
        isStreaming,
        isBusy,
      })
    ) {
      return
    }

    const verification = latestVerification
    const skippedPlan = plan
    if (!verification || !skippedPlan) {
      return
    }

    setPlan((current) =>
      current?.runId === skippedPlan.runId && current.status === 'armed'
        ? {
            ...current,
            status: 'skipped',
            sourceTraceId: verification.traceId,
          }
        : current
    )
    void rendererIpc
      .appendSelfIterationEvent({
        runId: skippedPlan.runId,
        kind: 'note',
        title: 'Auto repair skipped after passing verification',
        summary: summarizeVerificationEvidence(verification),
        payload: {
          traceId: verification.traceId,
          command: verification.command,
          verificationStatus: verification.verificationStatus,
        },
      })
      .then(() => {
        void refreshLedger()
      })
      .catch(() => null)
  }, [
    isBusy,
    isStreaming,
    latestVerification,
    latestVerificationFailed,
    plan,
    refreshLedger,
    runtimeStatus,
    setPlan,
  ])

  useEffect(() => {
    if (
      !plan ||
      plan.status !== 'repairing' ||
      !latestVerification ||
      !plan.repairDispatchedAt ||
      isStreaming
    ) {
      return
    }

    if (latestVerification.timestamp < plan.repairDispatchedAt) {
      return
    }

    setPlan((current) =>
      current?.runId === plan.runId ? { ...current, status: 'completed' } : current
    )
    void rendererIpc
      .appendSelfIterationEvent({
        runId: plan.runId,
        kind: isFailedVerificationEvidence(latestVerification) ? 'error' : 'note',
        title: isFailedVerificationEvidence(latestVerification)
          ? 'Auto repair verification still failed'
          : 'Auto repair verification passed',
        summary: summarizeVerificationEvidence(latestVerification),
        payload: {
          traceId: latestVerification.traceId,
          command: latestVerification.command,
          verificationStatus: latestVerification.verificationStatus,
          issues: latestVerification.issues,
        },
      })
      .then(() => {
        void refreshLedger()
      })
      .catch(() => null)
  }, [isStreaming, latestVerification, plan, refreshLedger, setPlan])
}
