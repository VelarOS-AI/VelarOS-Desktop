import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import type { ChatRunStatus } from '@hooks/chat'
import {
  formatVerificationEvidenceForPrompt,
  summarizeVerificationEvidence,
  type SelfIterationVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'
import { formatTargetRuntimeSnapshotForPrompt } from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@utils/selfIteration/selfIterationProjectGuidance.utils'

export interface AutoRepairPlan {
  runId: string
  objective: string
  armedAt: number
  status: 'armed' | 'repairing' | 'completed' | 'skipped' | 'failed'
  sourceTraceId: string | null
  repairDispatchedAt: number | null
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

export function buildSelfIterationRepairObjective(evidence: SelfIterationVerificationEvidence): string {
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
