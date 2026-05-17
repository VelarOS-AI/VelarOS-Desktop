import type { WorkbenchActionPromptId } from '@/features/workbench/models/actions/workbenchActionPrompts'
import type { WorkbenchActionRunVerificationEvidence } from '@/features/workbench/models/actions/workbenchActionResultEvidence'

export const WORKBENCH_ACTION_RUNS_STORAGE_KEY = 'velaros.workbench.action-runs.v1'
const MAX_RUNS_PER_PROJECT = 20
const MAX_CHANGED_FILES_PER_RUN = 8
const log = typeof Log === 'undefined' ? null : Log.tag('workbench-action-runs')

export type WorkbenchActionRunStatus = 'drafted' | 'dispatched' | 'completed' | 'failed'

export interface WorkbenchActionRunRecord {
  id: string
  projectId: string
  actionId: WorkbenchActionPromptId
  targetPath: string | null
  command: string | null
  sessionId: string | null
  promptPreview: string
  status: WorkbenchActionRunStatus
  createdAt: number
  updatedAt: number
  dispatchedAt: number | null
  completedAt: number | null
  resultStatus: string | null
  resultSummary: string | null
  resultDetails: string | null
  changedFiles: string[]
  verificationEvidence: WorkbenchActionRunVerificationEvidence | null
}

interface WorkbenchActionRunStore {
  [projectId: string]: WorkbenchActionRunRecord[]
}

interface CreateWorkbenchActionRunInput {
  projectId: string
  actionId: WorkbenchActionPromptId
  targetPath: string | null
  command?: string | null
  prompt: string
}

function createRunId(): string {
  return `workbench-action-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizePromptPreview(prompt: string): string {
  return prompt.trim().replace(/\s+/g, ' ').slice(0, 160)
}

function normalizeChangedFiles(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  return [
    ...new Set(
      value
        .filter((path): path is string => typeof path === 'string')
        .map((path) => path.trim())
        .filter((path) => path.length > 0)
    ),
  ].slice(0, MAX_CHANGED_FILES_PER_RUN)
}

function isVerificationEvidence(value: unknown): value is WorkbenchActionRunVerificationEvidence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  const candidate = value as Partial<WorkbenchActionRunVerificationEvidence>
  return (
    (candidate.command === null || typeof candidate.command === 'string') &&
    (candidate.success === null || typeof candidate.success === 'boolean') &&
    (candidate.exitCode === null || typeof candidate.exitCode === 'number') &&
    (candidate.summary === null || typeof candidate.summary === 'string')
  )
}

function readWorkbenchActionRunStore(storage: Storage = localStorage): WorkbenchActionRunStore {
  const raw = storage.getItem(WORKBENCH_ACTION_RUNS_STORAGE_KEY)
  if (!raw) {
    return {}
  }

  try {
    const parsed = JSON.parse(raw) as WorkbenchActionRunStore
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }

    return parsed
  } catch (error) {
    log?.debug('读取 workbench action 运行记录失败，使用空记录', {
      error: String(error),
    })
    return {}
  }
}

function isActionRunRecord(value: unknown): value is WorkbenchActionRunRecord {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as Partial<WorkbenchActionRunRecord>
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.projectId === 'string' &&
    typeof candidate.actionId === 'string' &&
    (candidate.targetPath === null || typeof candidate.targetPath === 'string') &&
    (candidate.command === null || typeof candidate.command === 'string') &&
    (candidate.sessionId === undefined ||
      candidate.sessionId === null ||
      typeof candidate.sessionId === 'string') &&
    typeof candidate.promptPreview === 'string' &&
    (candidate.status === 'drafted' ||
      candidate.status === 'dispatched' ||
      candidate.status === 'completed' ||
      candidate.status === 'failed') &&
    typeof candidate.createdAt === 'number' &&
    typeof candidate.updatedAt === 'number' &&
    (candidate.dispatchedAt === undefined ||
      candidate.dispatchedAt === null ||
      typeof candidate.dispatchedAt === 'number') &&
    (candidate.completedAt === undefined ||
      candidate.completedAt === null ||
      typeof candidate.completedAt === 'number') &&
    (candidate.resultStatus === undefined ||
      candidate.resultStatus === null ||
      typeof candidate.resultStatus === 'string') &&
    (candidate.resultSummary === undefined ||
      candidate.resultSummary === null ||
      typeof candidate.resultSummary === 'string') &&
    (candidate.resultDetails === undefined ||
      candidate.resultDetails === null ||
      typeof candidate.resultDetails === 'string') &&
    (candidate.changedFiles === undefined ||
      (Array.isArray(candidate.changedFiles) &&
        candidate.changedFiles.every((path) => typeof path === 'string'))) &&
    (candidate.verificationEvidence === undefined ||
      candidate.verificationEvidence === null ||
      isVerificationEvidence(candidate.verificationEvidence))
  )
}

function normalizeActionRunRecord(run: WorkbenchActionRunRecord): WorkbenchActionRunRecord {
  return {
    ...run,
    sessionId: run.sessionId ?? null,
    dispatchedAt: run.dispatchedAt ?? null,
    completedAt: run.completedAt ?? null,
    resultStatus: run.resultStatus ?? null,
    resultSummary: run.resultSummary ?? null,
    resultDetails: run.resultDetails ?? null,
    changedFiles: normalizeChangedFiles(run.changedFiles),
    verificationEvidence: isVerificationEvidence(run.verificationEvidence)
      ? run.verificationEvidence
      : null,
  }
}

function writeWorkbenchActionRunStore(
  store: WorkbenchActionRunStore,
  storage: Storage = localStorage
): void {
  storage.setItem(WORKBENCH_ACTION_RUNS_STORAGE_KEY, JSON.stringify(store))
}

export function readWorkbenchActionRuns(
  projectId: string,
  storage: Storage = localStorage
): WorkbenchActionRunRecord[] {
  const store = readWorkbenchActionRunStore(storage)
  const runs = Array.isArray(store[projectId]) ? store[projectId] : []

  return runs
    .filter(isActionRunRecord)
    .map(normalizeActionRunRecord)
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_RUNS_PER_PROJECT)
}

export function createWorkbenchActionRun(
  input: CreateWorkbenchActionRunInput,
  storage: Storage = localStorage
): WorkbenchActionRunRecord {
  const now = Date.now()
  const run: WorkbenchActionRunRecord = {
    id: createRunId(),
    projectId: input.projectId,
    actionId: input.actionId,
    targetPath: input.targetPath,
    command: input.command?.trim() || null,
    sessionId: null,
    promptPreview: normalizePromptPreview(input.prompt),
    status: 'drafted',
    createdAt: now,
    updatedAt: now,
    dispatchedAt: null,
    completedAt: null,
    resultStatus: null,
    resultSummary: null,
    resultDetails: null,
    changedFiles: [],
    verificationEvidence: null,
  }
  const store = readWorkbenchActionRunStore(storage)
  const projectRuns = [run, ...readWorkbenchActionRuns(input.projectId, storage)].slice(
    0,
    MAX_RUNS_PER_PROJECT
  )

  writeWorkbenchActionRunStore(
    {
      ...store,
      [input.projectId]: projectRuns,
    },
    storage
  )

  return run
}

export function markWorkbenchActionRunDispatched(
  runId: string,
  sessionId: string | null = null,
  storage: Storage = localStorage
): WorkbenchActionRunRecord | null {
  const store = readWorkbenchActionRunStore(storage)
  const now = Date.now()
  let updatedRun: WorkbenchActionRunRecord | null = null
  const nextStore = Object.fromEntries(
    Object.entries(store).map(([projectId, runs]) => [
      projectId,
      Array.isArray(runs)
        ? runs.map((run) => {
            if (!isActionRunRecord(run) || run.id !== runId) {
              return run
            }

            updatedRun = {
              ...normalizeActionRunRecord(run),
              sessionId,
              status: 'dispatched',
              updatedAt: now,
              dispatchedAt: now,
            }
            return updatedRun
          })
        : runs,
    ])
  )

  if (updatedRun) {
    writeWorkbenchActionRunStore(nextStore, storage)
  }

  return updatedRun
}

export function markWorkbenchActionRunFinished(
  runId: string,
  result: {
    status: 'completed' | 'failed'
    resultStatus: string
    resultSummary?: string | null
    resultDetails?: string | null
    changedFiles?: string[]
    verificationEvidence?: WorkbenchActionRunVerificationEvidence | null
  },
  storage: Storage = localStorage
): WorkbenchActionRunRecord | null {
  const store = readWorkbenchActionRunStore(storage)
  const now = Date.now()
  let updatedRun: WorkbenchActionRunRecord | null = null
  const resultSummary = result.resultSummary?.trim() || null
  const resultDetails = result.resultDetails?.trim() || null
  const changedFiles = normalizeChangedFiles(result.changedFiles)
  const verificationEvidence = isVerificationEvidence(result.verificationEvidence)
    ? result.verificationEvidence
    : null
  const nextStore = Object.fromEntries(
    Object.entries(store).map(([projectId, runs]) => [
      projectId,
      Array.isArray(runs)
        ? runs.map((run) => {
            if (!isActionRunRecord(run) || run.id !== runId) {
              return run
            }

            updatedRun = {
              ...normalizeActionRunRecord(run),
              status: result.status,
              updatedAt: now,
              completedAt: now,
              resultStatus: result.resultStatus,
              resultSummary,
              resultDetails,
              changedFiles,
              verificationEvidence,
            }
            return updatedRun
          })
        : runs,
    ])
  )

  if (updatedRun) {
    writeWorkbenchActionRunStore(nextStore, storage)
  }

  return updatedRun
}
