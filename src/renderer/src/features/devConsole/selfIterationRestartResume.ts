import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import { formatTargetRuntimeSnapshotForPrompt } from './selfIterationRuntimeSnapshot'
import {
  formatVerificationEvidenceForPrompt,
  summarizeVerificationEvidence,
  type SelfIterationVerificationEvidence,
} from './selfIterationVerification'

const RESTART_RESUME_STORAGE_KEY = 'velaros.selfIteration.pendingRestartResume.v1'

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
    '[Self Lab / control app restarted continuation]',
    `Run ledger: ${run.id}`,
    `Locked workspace: ${workspaceRoot ?? run.workspaceRoot}`,
    `Objective: ${run.objective}`,
    '',
    'Continuation contract:',
    '1. Treat this as the same self-iteration run before the control app restart.',
    '2. Inspect the current git diff and recent ledger context before editing.',
    '3. Continue the smallest useful next step toward the objective.',
    '4. If prior validation failed, repair only the indicated cause and rerun the relevant verification.',
    '5. If restart verification is still needed, restart the isolated runtime target before concluding.',
    '6. Stop for confirmation before destructive commands or irreversible git operations.',
    '',
    resumeBrief ? `Ledger resume brief:\n${resumeBrief}` : 'Ledger resume brief: unavailable',
    '',
    `Latest verification summary: ${summarizeVerificationEvidence(latestVerification)}`,
    formatVerificationEvidenceForPrompt(latestVerification),
    '',
    targetDiagnostic
      ? `Runtime target diagnostic:\n${targetDiagnostic.resumePrompt}`
      : 'Runtime target diagnostic: unavailable',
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

  window.localStorage.setItem(RESTART_RESUME_STORAGE_KEY, JSON.stringify(intent))
}

export function readPendingSelfIterationRestartResume(): SelfIterationRestartResumeIntent | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(RESTART_RESUME_STORAGE_KEY)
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

export function clearPendingSelfIterationRestartResume(): void {
  if (typeof window === 'undefined') {
    return
  }

  window.localStorage.removeItem(RESTART_RESUME_STORAGE_KEY)
}

export function hasPendingSelfIterationRestartResume(): boolean {
  return readPendingSelfIterationRestartResume() !== null
}
