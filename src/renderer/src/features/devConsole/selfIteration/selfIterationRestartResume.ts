import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@utils/selfIteration/selfIterationProjectGuidance.utils'
import { formatTargetRuntimeSnapshotForPrompt } from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import {
  formatVerificationEvidenceForPrompt,
  type SelfIterationVerificationEvidence,
  summarizeVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'

export const SELF_ITERATION_RESTART_RESUME_STORAGE_KEY =
  'velaros.selfIteration.pendingRestartResume.v1'

export interface SelfIterationRestartResumeIntent {
  version: 1
  sessionId: string
  runId: string
  workspaceRoot: string
  objective: string
  prompt: string
  autoDispatch: boolean
  createdAt: number
}

export interface BuildSelfIterationRestartResumePromptInput {
  run: SelfIterationRunRecord
  workspaceRoot: string | null
  resumeBrief: string | null
  latestVerification: SelfIterationVerificationEvidence | null
  targetDiagnostic: SelfIterationTargetDiagnostic | null
  targetRuntimeSnapshot: SelfIterationTargetRuntimeSnapshot | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

export function buildSelfIterationRestartResumePrompt({
  run,
  workspaceRoot,
  resumeBrief,
  latestVerification,
  targetDiagnostic,
  targetRuntimeSnapshot,
}: BuildSelfIterationRestartResumePromptInput): string {
  return [
    '[Self Lab / 控制端重启续接]',
    `运行账本：${run.id}`,
    `锁定工作区：${workspaceRoot ?? run.workspaceRoot}`,
    `目标：${run.objective}`,
    '',
    buildSelfIterationProjectGuidancePrompt('zh-CN'),
    '',
    '续接契约：',
    '1. 把这次任务视为控制端重启前同一轮自迭代的续接。',
    '2. 编辑前先检查当前 git diff 和最近账本上下文，确认 promotion 已把隔离分支快进合回稳定源工作区。',
    '3. 朝目标继续最小有用下一步。',
    `4. 如果之前验证失败，只修复证据指向的原因；修复后运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND} 完整架构测试。`,
    '5. 如果仍需要重启后验证，收尾前重启隔离分身并完成验证。',
    '6. 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。',
    '7. 破坏性命令或不可逆 Git 操作前必须请求确认。',
    '',
    resumeBrief ? `账本续接摘要：\n${resumeBrief}` : '账本续接摘要：不可用',
    '',
    `最新验证摘要：${summarizeVerificationEvidence(latestVerification)}`,
    formatVerificationEvidenceForPrompt(latestVerification),
    '',
    targetDiagnostic
      ? `分身运行诊断：\n${targetDiagnostic.resumePrompt}`
      : '分身运行诊断：不可用',
    '',
    formatTargetRuntimeSnapshotForPrompt(targetRuntimeSnapshot),
  ].join('\n')
}

export function savePendingSelfIterationRestartResume(
  intent: SelfIterationRestartResumeIntent
): void {
  if (typeof window === 'undefined') {
    return
  }

  window.localStorage.setItem(SELF_ITERATION_RESTART_RESUME_STORAGE_KEY, JSON.stringify(intent))
}

export function readPendingSelfIterationRestartResume(): SelfIterationRestartResumeIntent | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(SELF_ITERATION_RESTART_RESUME_STORAGE_KEY)
    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as unknown
    if (!isRecord(parsed) || parsed.version !== 1) {
      return null
    }

    const sessionId = readString(parsed.sessionId)
    const runId = readString(parsed.runId)
    const workspaceRoot = readString(parsed.workspaceRoot)
    const objective = readString(parsed.objective)
    const prompt = readString(parsed.prompt)
    const createdAt = typeof parsed.createdAt === 'number' ? parsed.createdAt : null

    if (!sessionId || !runId || !workspaceRoot || !objective || !prompt || !createdAt) {
      return null
    }

    return {
      version: 1,
      sessionId,
      runId,
      workspaceRoot,
      objective,
      prompt,
      autoDispatch: parsed.autoDispatch === true,
      createdAt,
    }
  } catch {
    return null
  }
}

export function readPendingSelfIterationRestartResumeIds(): {
  sessionId: string
  runId: string
} | null {
  const pending = readPendingSelfIterationRestartResume()
  return pending ? { sessionId: pending.sessionId, runId: pending.runId } : null
}

export function clearPendingSelfIterationRestartResume(): void {
  if (typeof window === 'undefined') {
    return
  }

  window.localStorage.removeItem(SELF_ITERATION_RESTART_RESUME_STORAGE_KEY)
}

export function hasPendingSelfIterationRestartResume(): boolean {
  return readPendingSelfIterationRestartResume() !== null
}
