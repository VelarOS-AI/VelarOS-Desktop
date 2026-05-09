import { useCallback, useEffect, useState } from 'react'
import { AppError } from '@shared/error'
import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import type { ChatRunStatus } from '@/hooks/chat'
import {
  formatVerificationEvidenceForPrompt,
  isFailedVerificationEvidence,
  summarizeVerificationEvidence,
  type SelfIterationVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'
import { formatTargetRuntimeSnapshotForPrompt } from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@/utils/selfIteration/selfIterationProjectGuidance.utils'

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
  return `修复失败验证：${evidence.command ?? evidence.toolName ?? evidence.traceId}`
}

export function buildSelfIterationRepairPrompt(input: SelfIterationRepairPromptInput): string {
  const command = input.evidence.command ?? '失败的验证命令'
  const repairLimit = input.isAutomatic
    ? '5. 这是当前闭环任务唯一一次自动修复尝试。'
    : '5. 如果失败原因不明确或需要破坏性操作，修复一次后停止。'
  const destructiveGuard = input.isAutomatic
    ? '6. 如果失败原因不明确、需要破坏性操作或超出锁定工作区，立刻停止。'
    : null
  const documentationGuard = input.isAutomatic
    ? '7. 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。'
    : '6. 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。'

  return [
    '[Self Lab / 监督验证修复]',
    `运行账本：${input.run.id}`,
    `锁定工作区：${input.lockedWorkspaceRoot ?? '不可用'}`,
    '',
    buildSelfIterationProjectGuidancePrompt('zh-CN'),
    '',
    '修复契约：',
    '1. 编辑前先检查当前 git diff 和相关文件。',
    '2. 不要触碰模型路由、OpenRouter 或模型选择代码；另一条流程可能正在处理那里。',
    '3. 只修复下面验证证据指向的原因，并保持修改在当前自我迭代隔离 worktree 分支。',
    `4. 如果仍适用，先重跑失败的验证命令；修复完成后必须运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND} 完整架构测试。`,
    repairLimit,
    destructiveGuard,
    documentationGuard,
    '',
    input.resumeBrief
      ? `账本续接摘要：\n${input.resumeBrief}`
      : '账本续接摘要：不可用',
    '',
    formatVerificationEvidenceForPrompt(input.evidence),
    '',
    input.targetDiagnostic
      ? `分身运行诊断：\n${input.targetDiagnostic.resumePrompt}`
      : '分身运行诊断：不可用',
    '',
    formatTargetRuntimeSnapshotForPrompt(input.targetRuntimeSnapshot),
    '',
    `修复目标：让 ${command} 通过，并通过 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，避免大范围重构。`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
}

export function hasSelfIterationRunSettled(status: ChatRunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'max-steps'
}

export function shouldSkipArmedAutoRepairPlan(input: {
  plan: AutoRepairPlan | null
  latestVerification: SelfIterationVerificationEvidence | null
  latestVerificationFailed: boolean
  runtimeStatus: ChatRunStatus
  isStreaming: boolean
  isBusy: boolean
}): boolean {
  if (
    !input.plan ||
    input.plan.status !== 'armed' ||
    !input.latestVerification ||
    input.latestVerificationFailed ||
    input.isStreaming ||
    input.isBusy ||
    !hasSelfIterationRunSettled(input.runtimeStatus)
  ) {
    return false
  }

  return (
    input.latestVerification.timestamp >= input.plan.armedAt &&
    input.latestVerification.traceId !== input.plan.sourceTraceId
  )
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
    void window.api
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
