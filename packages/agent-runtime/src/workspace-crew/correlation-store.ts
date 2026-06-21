import type { WorkspaceEnvelope, WorkspaceEnvelopeResult } from './types'
import { WorkspaceEnvelopeStatus } from './types'

type WorkspaceFutureState = 'pending' | 'resolved'

interface WorkspaceCorrelationFutureRecord {
  envelope: WorkspaceEnvelope
  deadlineAt: number
  state: WorkspaceFutureState
  result: Nullable<WorkspaceEnvelopeResult>
  promise: Promise<WorkspaceEnvelopeResult>
}

interface WorkspaceCorrelationFutureSnapshot {
  envelopeId: string
  correlationId: string
  fromInstanceId: string
  toInstanceId: string
  deadlineAt: number
  state: WorkspaceFutureState
  result: Nullable<WorkspaceEnvelopeResult>
}

interface StoredWorkspaceFuture extends WorkspaceCorrelationFutureRecord {
  resolve: (result: WorkspaceEnvelopeResult) => void
}

function createWorkspaceEnvelopeResult(input: {
  envelope: WorkspaceEnvelope
  status: WorkspaceEnvelopeResult['status']
  summary: string
  code?: string
  message?: string
}): WorkspaceEnvelopeResult {
  return {
    envelopeId: input.envelope.envelopeId,
    correlationId: input.envelope.correlationId,
    status: input.status,
    summary: input.summary,
    artifacts: [],
    ...(input.code || input.message
      ? {
          error: {
            code: input.code ?? input.status,
            message: input.message ?? input.summary,
          },
        }
      : {}),
  }
}

class CorrelationFutureStore {
  private readonly records = new Map<string, StoredWorkspaceFuture>()

  public create(envelope: WorkspaceEnvelope, now: number): WorkspaceCorrelationFutureRecord {
    const existing = this.records.get(envelope.envelopeId)
    if (existing) return existing

    let resolveFuture: (result: WorkspaceEnvelopeResult) => void = () => undefined
    const promise = new Promise<WorkspaceEnvelopeResult>((resolve) => {
      resolveFuture = resolve
    })
    const record: StoredWorkspaceFuture = {
      envelope,
      deadlineAt: now + envelope.constraints.deadlineMs!,
      state: 'pending',
      result: null,
      promise,
      resolve: resolveFuture,
    }
    this.records.set(envelope.envelopeId, record)
    return record
  }

  public get(envelopeId: string): Nullable<WorkspaceCorrelationFutureRecord> {
    return toNullable(this.records.get(envelopeId))
  }

  public list(): WorkspaceCorrelationFutureRecord[] {
    return [...this.records.values()]
  }

  public snapshot(): WorkspaceCorrelationFutureSnapshot[] {
    return this.list().map((record) => ({
      envelopeId: record.envelope.envelopeId,
      correlationId: record.envelope.correlationId,
      fromInstanceId: record.envelope.fromInstanceId,
      toInstanceId: record.envelope.toInstanceId,
      deadlineAt: record.deadlineAt,
      state: record.state,
      result: record.result,
    }))
  }

  public resolve(
    envelopeId: string,
    result: WorkspaceEnvelopeResult
  ): Nullable<WorkspaceEnvelopeResult> {
    const record = this.records.get(envelopeId)
    if (!record) return null
    if (record.state === 'resolved') return record.result
    record.state = 'resolved'
    record.result = result
    record.resolve(result)
    return result
  }

  public expireDeadlines(now: number): WorkspaceEnvelopeResult[] {
    const results: WorkspaceEnvelopeResult[] = []
    for (const record of this.records.values()) {
      if (record.state !== 'pending' || record.deadlineAt > now) continue
      const result = createWorkspaceEnvelopeResult({
        envelope: record.envelope,
        status: WorkspaceEnvelopeStatus.Timeout,
        summary: 'Workspace envelope timed out before a result was produced.',
        code: 'deadline-timeout',
        message: 'Workspace envelope deadline elapsed.',
      })
      this.resolve(record.envelope.envelopeId, result)
      results.push(result)
    }
    return results
  }

  public cancel(envelopeId: string, reason: string): Nullable<WorkspaceEnvelopeResult> {
    const record = this.records.get(envelopeId)
    if (!record) return null
    const result = createWorkspaceEnvelopeResult({
      envelope: record.envelope,
      status: WorkspaceEnvelopeStatus.Cancelled,
      summary: reason,
      code: 'cancelled',
      message: reason,
    })
    return this.resolve(envelopeId, result)
  }
}

export {
  CorrelationFutureStore,
  createWorkspaceEnvelopeResult,
}
export type {
  WorkspaceCorrelationFutureRecord,
  WorkspaceCorrelationFutureSnapshot,
}
