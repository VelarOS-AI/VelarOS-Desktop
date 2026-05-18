import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'


import type {
  SelfIterationTaskQualityEvidence,
  SelfIterationTaskRunnerDispatch,
  SelfIterationTaskRunnerExecution,
} from '@shared/types'

interface QualityStatusPayload {
  runId?: unknown
  status?: unknown
  completedAt?: unknown
  requiredSuites?: unknown
  testSummary?: unknown
  qualityAssessment?: unknown
  runJsonPath?: unknown
  summaryPath?: unknown
  htmlPath?: unknown
  artifacts?: {
    runJson?: unknown
    summary?: unknown
    html?: unknown
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function readJsonFile(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, 'utf-8'))
}

function toOptionalString(value: unknown): Nullable<string> {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function toStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

function toRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function parseTime(value: Nullable<string>): Nullable<number> {
  if (!value) {
    return null
  }

  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

function createUnavailableEvidence(
  dispatch: SelfIterationTaskRunnerDispatch,
  error: string
): SelfIterationTaskQualityEvidence {
  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskQualityEvidence',
    generatedAt: nowIso(),
    taskId: dispatch.taskId,
    runId: dispatch.runId,
    source: 'latest-quality-run',
    status: 'missing',
    qualityRunId: null,
    qualityStatus: null,
    qualityCommand: dispatch.qualityCommand,
    completedAt: null,
    isFreshForRunner: false,
    freshnessReason: error,
    runJsonPath: null,
    summaryPath: null,
    htmlPath: null,
    requiredSuites: [],
    testSummary: null,
    qualityAssessment: null,
    nextActions: [
      `Run quality gate: ${dispatch.qualityCommand}.`,
      'Refresh task status after a new quality report is available.',
    ],
    error,
  }
}

function collectTaskQualityEvidence(
  dispatch: SelfIterationTaskRunnerDispatch,
  runnerExecution: SelfIterationTaskRunnerExecution
): SelfIterationTaskQualityEvidence {
  const latestPath = resolve(dispatch.workspaceRoot, '.velaros', 'test-runs', 'latest.json')
  if (!existsSync(latestPath)) {
    return createUnavailableEvidence(dispatch, `No quality status found at ${latestPath}.`)
  }

  let payload: QualityStatusPayload
  try {
    payload = readJsonFile(latestPath) as QualityStatusPayload
  } catch (error) {
    return createUnavailableEvidence(
      dispatch,
      `Failed to read quality status: ${error instanceof Error ? error.message : String(error)}`
    )
  }

  const completedAt = toOptionalString(payload.completedAt)
  const qualityCompletedAt = parseTime(completedAt)
  const runnerStartedAt = parseTime(runnerExecution.startedAt)
  const qualityRunId = toOptionalString(payload.runId)
  const qualityStatus = toOptionalString(payload.status)
  const isFreshForRunner =
    isNotNull(qualityCompletedAt) &&
    isNotNull(runnerStartedAt) &&
    qualityCompletedAt >= runnerStartedAt
  const qualityAssessment = toRecord(payload.qualityAssessment)
  const assessmentNextActions = toStringArray(qualityAssessment?.nextActions)
  const status = isFreshForRunner ? 'available' : 'stale'
  const freshnessReason = isFreshForRunner
    ? `Quality run ${qualityRunId ?? 'unknown'} completed after the internal runner started.`
    : 'Latest quality report is missing or older than the internal runner execution.'
  const nextActions = isFreshForRunner
    ? assessmentNextActions
    : [
        `Run quality gate: ${dispatch.qualityCommand}.`,
        'Refresh task status after the internal AI produces fresh quality evidence.',
      ]

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskQualityEvidence',
    generatedAt: nowIso(),
    taskId: dispatch.taskId,
    runId: dispatch.runId,
    source: 'latest-quality-run',
    status,
    qualityRunId,
    qualityStatus,
    qualityCommand: dispatch.qualityCommand,
    completedAt,
    isFreshForRunner,
    freshnessReason,
    runJsonPath: toOptionalString(payload.runJsonPath) ?? toOptionalString(payload.artifacts?.runJson),
    summaryPath: toOptionalString(payload.summaryPath) ?? toOptionalString(payload.artifacts?.summary),
    htmlPath: toOptionalString(payload.htmlPath) ?? toOptionalString(payload.artifacts?.html),
    requiredSuites: toStringArray(payload.requiredSuites),
    testSummary: toRecord(payload.testSummary),
    qualityAssessment,
    nextActions,
    error: null,
  }
}

export { collectTaskQualityEvidence }
