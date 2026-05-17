import { useState } from 'react'

import { AppError } from '@shared/error'
import type {
  SelfIterationRunRecord, SelfIterationTargetDiagnostic, SelfIterationTargetRuntimeSnapshot, } from '@shared/types'
import type { ChatRunStatus } from '@hooks/chat'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import {
  formatVerificationEvidenceForPrompt,
  type SelfIterationVerificationEvidence,
  summarizeVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'
import { rendererIpc } from '@/ipc'

import {
  type AutoRepairPlan,
  buildSelfIterationRepairObjective,
  buildSelfIterationRepairPrompt,
} from './selfIterationAutoRepair/selfIterationAutoRepair.pure'
import { useSelfIterationAutoRepairPlanEffects } from './selfIterationAutoRepair/useSelfIterationAutoRepairPlanEffects'

export type {
  AutoRepairPlan,
  SelfIterationRepairPromptInput,
} from './selfIterationAutoRepair/selfIterationAutoRepair.pure'
export {
  buildSelfIterationRepairObjective,
  buildSelfIterationRepairPrompt,
  hasSelfIterationRunSettled,
  shouldSkipArmedAutoRepairPlan,
} from './selfIterationAutoRepair/selfIterationAutoRepair.pure'

interface SelfIterationPromptDispatchOptions {
  objective: string
  eventTitle: string
  buildPrompt: (run: SelfIterationRunRecord) => string
  displayText?: string
  files?: File[]
  clearComposer?: boolean
  run?: SelfIterationRunRecord
}

interface SelfIterationAutoRepairInput {
  activeRun: Nullable<SelfIterationRunRecord>
  runtimeStatus: ChatRunStatus
  isStreaming: boolean
  isBusy: boolean
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  lockedWorkspaceRoot: Nullable<string>
  resumeBrief: Nullable<string>
  targetDiagnostic: Nullable<SelfIterationTargetDiagnostic>
  targetRuntimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
  ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
  dispatchPrompt: (options: SelfIterationPromptDispatchOptions) => Promise<boolean>
  refreshLedger: () => Promise<void>
  onAutoRepairError: (error: AppError) => void
}

interface SelfIterationAutoRepairState {
  plan: Nullable<AutoRepairPlan>
  arm: (run: SelfIterationRunRecord, objective: string) => Promise<void>
  dispatchManualRepair: () => Promise<boolean>
}

export function useSelfIterationAutoRepair({
  activeRun,
  runtimeStatus,
  isStreaming,
  isBusy,
  latestVerification,
  latestVerificationFailed,
  lockedWorkspaceRoot,
  resumeBrief,
  targetDiagnostic,
  targetRuntimeSnapshot,
  ensureRun,
  dispatchPrompt,
  refreshLedger,
  onAutoRepairError,
}: SelfIterationAutoRepairInput): SelfIterationAutoRepairState {
  const onAutoRepairErrorLatest = useLatest(onAutoRepairError)
  const [plan, setPlan] = useState<Nullable<AutoRepairPlan>>(null)

  const arm = useMemoizedFn(async (run: SelfIterationRunRecord, objective: string): Promise<void> => {
    const nextPlan: AutoRepairPlan = {
      runId: run.id,
      objective,
      armedAt: Date.now(),
      status: 'armed',
      sourceTraceId: null,
      repairDispatchedAt: null,
    }
    setPlan(nextPlan)
    await rendererIpc.selfIteration.appendSelfIterationEvent({
        runId: run.id,
        kind: 'note',
        title: 'Auto repair armed',
        summary:
          'The supervisor will dispatch one repair pass if this closed-loop run ends with a failed verification.',
        payload: {
          maxAttempts: 1,
        },
      })
      .catch(() => null)
  })

  const dispatchRepairForEvidence = useMemoizedFn(
    async (
      run: SelfIterationRunRecord,
      evidence: SelfIterationVerificationEvidence,
      isAutomatic: boolean
    ): Promise<boolean> => {
      const objective = isAutomatic
        ? `Auto repair failed verification: ${
            evidence.command ?? evidence.toolName ?? evidence.traceId
          }`
        : buildSelfIterationRepairObjective(evidence)

      await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: run.id,
          kind: 'verification',
          title: isAutomatic
            ? 'Auto repair triggered by failed verification'
            : 'Repair prompt prepared from failed verification',
          summary: summarizeVerificationEvidence(evidence),
          payload: {
            traceId: evidence.traceId,
            command: evidence.command,
            verificationStatus: evidence.verificationStatus,
            issues: evidence.issues,
            maxAttempts: isAutomatic ? 1 : undefined,
          },
        })
        .catch(() => null)

      const dispatchedAt = Date.now()
      const dispatched = await dispatchPrompt({
        objective,
        eventTitle: isAutomatic ? 'Auto repair prompt dispatched' : 'Repair prompt dispatched',
        displayText: objective,
        buildPrompt: (nextRun) =>
          buildSelfIterationRepairPrompt({
            run: nextRun,
            evidence,
            lockedWorkspaceRoot,
            resumeBrief,
            targetDiagnostic,
            targetRuntimeSnapshot,
            isAutomatic,
          }),
        run,
        clearComposer: !isAutomatic,
      })

      if (!dispatched) {
        return false
      }

      if (isAutomatic) {
        setPlan((current) =>
          current?.runId === run.id
            ? {
                ...current,
                status: 'repairing',
                sourceTraceId: evidence.traceId,
                repairDispatchedAt: dispatchedAt,
              }
            : current
        )
      }

      await rendererIpc.selfIteration.updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase: 'repair',
          currentStep: isAutomatic
            ? 'auto repairing failed verification'
            : 'repairing failed verification',
          continuationBrief: [
            resumeBrief ?? run.continuationBrief,
            '',
            formatVerificationEvidenceForPrompt(evidence),
          ]
            .filter((value) => !!value)
            .join('\n'),
        })
        .catch(() => null)
      await refreshLedger()
      return true
    }
  )

  const dispatchManualRepair = useMemoizedFn(async (): Promise<boolean> => {
    if (!latestVerification || !latestVerificationFailed) {
      return false
    }

    const run = await ensureRun(buildSelfIterationRepairObjective(latestVerification))
    return dispatchRepairForEvidence(run, latestVerification, false)
  })

  const dispatchAutoRepair = useMemoizedFn(
    async (
      currentPlan: AutoRepairPlan,
      evidence: SelfIterationVerificationEvidence
    ): Promise<void> => {
      if (!activeRun || activeRun.id !== currentPlan.runId) {
        setPlan((current) =>
          current?.runId === currentPlan.runId ? { ...current, status: 'skipped' } : current
        )
        return
      }

      setPlan({
        ...currentPlan,
        status: 'repairing',
        sourceTraceId: evidence.traceId,
        repairDispatchedAt: Date.now(),
      })

      try {
        const dispatched = await dispatchRepairForEvidence(activeRun, evidence, true)
        if (!dispatched) {
          setPlan((current) =>
            current?.runId === currentPlan.runId ? { ...current, status: 'skipped' } : current
          )
        }
      } catch (error) {
        setPlan((current) =>
          current?.runId === currentPlan.runId ? { ...current, status: 'failed' } : current
        )
        await rendererIpc.selfIteration.appendSelfIterationEvent({
            runId: activeRun.id,
            kind: 'error',
            title: 'Auto repair dispatch failed',
            summary: AppError.from(error).message,
            payload: {
              sourceTraceId: evidence.traceId,
            },
          })
          .catch(() => null)
        onAutoRepairErrorLatest.current(AppError.from(error))
      }
    }
  )

  useSelfIterationAutoRepairPlanEffects({
    plan,
    setPlan,
    runtimeStatus,
    isStreaming,
    isBusy,
    latestVerification,
    latestVerificationFailed,
    dispatchAutoRepair,
    refreshLedger,
  })

  return {
    plan,
    arm,
    dispatchManualRepair,
  }
}
