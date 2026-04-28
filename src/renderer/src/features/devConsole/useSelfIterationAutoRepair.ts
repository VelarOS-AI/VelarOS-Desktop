import { useCallback, useEffect, useState } from 'react'
import { AppError } from '@shared/error'
import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import type { ChatRunStatus } from '../../hooks/chat'
import {
  formatVerificationEvidenceForPrompt,
  isFailedVerificationEvidence,
  summarizeVerificationEvidence,
  type SelfIterationVerificationEvidence,
} from './selfIterationVerification'
import { formatTargetRuntimeSnapshotForPrompt } from './selfIterationRuntimeSnapshot'

export interface AutoRepairPlan {
  runId: string
  objective: string
  armedAt: number
  status: 'armed' | 'repairing' | 'completed' | 'skipped' | 'failed'
  sourceTraceId: string | null
  repairDispatchedAt: number | null
}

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
  activeRun: SelfIterationRunRecord | null
  runtimeStatus: ChatRunStatus
  isStreaming: boolean
  isBusy: boolean
  latestVerification: SelfIterationVerificationEvidence | null
  latestVerificationFailed: boolean
  lockedWorkspaceRoot: string | null
  resumeBrief: string | null
  targetDiagnostic: SelfIterationTargetDiagnostic | null
  targetRuntimeSnapshot: SelfIterationTargetRuntimeSnapshot | null
  ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
  dispatchPrompt: (options: SelfIterationPromptDispatchOptions) => Promise<boolean>
  refreshLedger: () => Promise<void>
  onAutoRepairError: (error: AppError) => void
}

interface SelfIterationAutoRepairState {
  plan: AutoRepairPlan | null
  arm: (run: SelfIterationRunRecord, objective: string) => Promise<void>
  dispatchManualRepair: () => Promise<boolean>
}

export interface SelfIterationRepairPromptInput {
  run: SelfIterationRunRecord
  evidence: SelfIterationVerificationEvidence
  lockedWorkspaceRoot: string | null
  resumeBrief: string | null
  targetDiagnostic: SelfIterationTargetDiagnostic | null
  targetRuntimeSnapshot: SelfIterationTargetRuntimeSnapshot | null
  isAutomatic: boolean
}

export function buildSelfIterationRepairObjective(
  evidence: SelfIterationVerificationEvidence
): string {
  return `Repair failed verification: ${evidence.command ?? evidence.toolName ?? evidence.traceId}`
}

export function buildSelfIterationRepairPrompt(input: SelfIterationRepairPromptInput): string {
  const command = input.evidence.command ?? 'the failed verification command'
  const repairLimit = input.isAutomatic
    ? '5. This is the only automatic repair attempt for the current closed-loop pass.'
    : '5. Stop after one repair attempt if the failure is ambiguous or requires destructive actions.'
  const destructiveGuard = input.isAutomatic
    ? '6. Stop if the failure is ambiguous, destructive, or outside the locked workspace.'
    : null

  return [
    '[Self Lab / supervised verification repair]',
    `Run ledger: ${input.run.id}`,
    `Locked workspace: ${input.lockedWorkspaceRoot ?? 'unavailable'}`,
    '',
    'Repair contract:',
    '1. Inspect the current git diff and relevant files before editing.',
    '2. Do not touch model routing files or OpenRouter/model selection code; another process is working there.',
    '3. Fix only the cause indicated by the verification evidence below.',
    '4. Rerun the failed verification command if still appropriate; otherwise run the narrowest stronger relevant check.',
    repairLimit,
    destructiveGuard,
    '',
    input.resumeBrief
      ? `Ledger resume brief:\n${input.resumeBrief}`
      : 'Ledger resume brief: unavailable',
    '',
    formatVerificationEvidenceForPrompt(input.evidence),
    '',
    input.targetDiagnostic
      ? `Runtime target diagnostic:\n${input.targetDiagnostic.resumePrompt}`
      : 'Runtime target diagnostic: unavailable',
    '',
    formatTargetRuntimeSnapshotForPrompt(input.targetRuntimeSnapshot),
    '',
    `Repair objective: make ${command} pass without broad refactors.`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
}

export function hasSelfIterationRunSettled(status: ChatRunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'max-steps'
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
  const [plan, setPlan] = useState<AutoRepairPlan | null>(null)

  const arm = useCallback(async (run: SelfIterationRunRecord, objective: string): Promise<void> => {
    const nextPlan: AutoRepairPlan = {
      runId: run.id,
      objective,
      armedAt: Date.now(),
      status: 'armed',
      sourceTraceId: null,
      repairDispatchedAt: null,
    }
    setPlan(nextPlan)
    await window.api
      .appendSelfIterationEvent({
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
  }, [])

  const dispatchRepairForEvidence = useCallback(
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

      await window.api
        .appendSelfIterationEvent({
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

      await window.api
        .updateSelfIterationRun({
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
            .filter(Boolean)
            .join('\n'),
        })
        .catch(() => null)
      await refreshLedger()
      return true
    },
    [
      dispatchPrompt,
      lockedWorkspaceRoot,
      refreshLedger,
      resumeBrief,
      targetDiagnostic,
      targetRuntimeSnapshot,
    ]
  )

  const dispatchManualRepair = useCallback(async (): Promise<boolean> => {
    if (!latestVerification || !latestVerificationFailed) {
      return false
    }

    const run = await ensureRun(buildSelfIterationRepairObjective(latestVerification))
    return dispatchRepairForEvidence(run, latestVerification, false)
  }, [dispatchRepairForEvidence, ensureRun, latestVerification, latestVerificationFailed])

  const dispatchAutoRepair = useCallback(
    async (currentPlan: AutoRepairPlan, evidence: SelfIterationVerificationEvidence) => {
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
        await window.api
          .appendSelfIterationEvent({
            runId: activeRun.id,
            kind: 'error',
            title: 'Auto repair dispatch failed',
            summary: AppError.from(error).message,
            payload: {
              sourceTraceId: evidence.traceId,
            },
          })
          .catch(() => null)
        onAutoRepairError(AppError.from(error))
      }
    },
    [activeRun, dispatchRepairForEvidence, onAutoRepairError]
  )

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
    void window.api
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
  }, [isStreaming, latestVerification, plan, refreshLedger])

  return {
    plan,
    arm,
    dispatchManualRepair,
  }
}
