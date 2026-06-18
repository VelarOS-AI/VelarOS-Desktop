export type KernelBackgroundJobStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface StartKernelBackgroundJobInput {
  sessionId: string
  parentSessionId?: string
  kind: string
  label: string
  id?: string
  startedAt?: number
}

export interface KernelBackgroundJobManagerOptions {
  now?: () => number
  stalledAfterMs?: number
}

export interface KernelBackgroundJob {
  id: string
  sessionId: string
  parentSessionId?: string
  kind: string
  label: string
  status: KernelBackgroundJobStatus
  startedAt: number
  lastVisibleOutputAt: number
  stalledWarningQueued: boolean
  completedAt?: number
  result?: string
  error?: string
}

export interface KernelBackgroundJobOutputSnapshot {
  id: string
  sessionId: string
  parentSessionId?: string
  kind: string
  label: string
  status: KernelBackgroundJobStatus
  output: string
}

function cloneJob(job: KernelBackgroundJob): KernelBackgroundJob {
  return { ...job }
}

function assertNonBlank(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    throw new Error(`Kernel background job requires ${label}`)
  }
  return trimmed
}

class KernelBackgroundJobManager {
  private readonly jobs = new Map<string, KernelBackgroundJob>()
  private readonly outputByJob = new Map<string, string>()
  private readonly outputReadOffsetByJob = new Map<string, number>()
  private readonly completedNotesBySession = new Map<string, string[]>()
  private readonly now: () => number
  private readonly stalledAfterMs: number
  private nextId = 1

  constructor(options: KernelBackgroundJobManagerOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.stalledAfterMs = Math.max(0, Math.floor(options.stalledAfterMs ?? 0))
  }

  public start(input: StartKernelBackgroundJobInput): KernelBackgroundJob {
    const sessionId = assertNonBlank(input.sessionId, 'sessionId')
    const parentSessionId = trimOptional(input.parentSessionId)
    const kind = assertNonBlank(input.kind, 'kind')
    const label = assertNonBlank(input.label, 'label')
    const id = input.id ?? `${sessionId}:background:${this.nextId}`
    this.nextId += 1
    const startedAt = input.startedAt ?? this.now()

    if (this.jobs.has(id)) {
      throw new Error(`Kernel background job "${id}" already exists`)
    }

    const job: KernelBackgroundJob = {
      id,
      sessionId,
      parentSessionId,
      kind,
      label,
      status: 'running',
      startedAt,
      lastVisibleOutputAt: startedAt,
      stalledWarningQueued: false,
    }
    this.jobs.set(id, job)
    return cloneJob(job)
  }

  public runningForSession(sessionId: string): KernelBackgroundJob[] {
    return [...this.jobs.values()]
      .filter((job) => job.sessionId === sessionId && job.status === 'running')
      .map(cloneJob)
  }

  public recordVisibleOutput(id: string, input: { at?: number } = {}): KernelBackgroundJob {
    const job = this.requireRunning(id)
    job.lastVisibleOutputAt = input.at ?? this.now()
    return cloneJob(job)
  }

  public appendOutput(
    id: string,
    output: string,
    input: { at?: number } = {}
  ): KernelBackgroundJob {
    const job = this.requireJob(id)
    const chunk = output.toString()
    if (chunk.length > 0) {
      this.outputByJob.set(id, `${this.outputByJob.get(id) ?? ''}${chunk}`)
    }
    if (job.status === 'running') {
      job.lastVisibleOutputAt = input.at ?? this.now()
    }
    return cloneJob(job)
  }

  public readOutputForSession(
    sessionId: string,
    id: string
  ): Nullable<KernelBackgroundJobOutputSnapshot> {
    return this.outputForSession(sessionId, id, { consume: true })
  }

  public snapshotOutputForSession(
    sessionId: string,
    id: string
  ): Nullable<KernelBackgroundJobOutputSnapshot> {
    return this.outputForSession(sessionId, id, { consume: false })
  }

  public recordStalledJobs(input: { sessionId?: string; now?: number } = {}): number {
    if (this.stalledAfterMs <= 0) return 0

    const sessionId = input.sessionId?.trim()
    const now = input.now ?? this.now()
    let queued = 0

    for (const job of this.jobs.values()) {
      if (job.status !== 'running') continue
      if (sessionId && job.sessionId !== sessionId) continue
      if (job.stalledWarningQueued) continue
      if (now - job.lastVisibleOutputAt < this.stalledAfterMs) continue

      job.stalledWarningQueued = true
      this.pushNote(
        job.sessionId,
        `Background task ${formatJobReference(job)} may be stalled: no visible output for ${formatDuration(
          this.stalledAfterMs
        )}`
      )
      queued += 1
    }

    return queued
  }

  public complete(id: string, input: { result?: string } = {}): KernelBackgroundJob {
    return this.finish(id, 'completed', {
      result: input.result,
      note: (job) =>
        `Background task ${formatJobReference(job)} completed${
          input.result?.trim() ? `: ${input.result.trim()}` : '.'
        }`,
    })
  }

  public fail(id: string, input: { error?: string } = {}): KernelBackgroundJob {
    return this.finish(id, 'failed', {
      error: input.error,
      note: (job) =>
        `Background task ${formatJobReference(job)} failed${
          input.error?.trim() ? `: ${input.error.trim()}` : '.'
        }`,
    })
  }

  public cancelSession(sessionId: string): number {
    const now = this.now()
    const pending = new Set([assertNonBlank(sessionId, 'sessionId')])
    const cancelledIds = new Set<string>()
    let cancelledCount = 0

    while (true) {
      const batch = [...this.jobs.values()].filter(
        (job) =>
          job.status === 'running' &&
          !cancelledIds.has(job.id) &&
          this.matchesCancelLineage(job, pending)
      )
      if (batch.isEmpty) return cancelledCount

      for (const job of batch) {
        job.status = 'cancelled'
        job.completedAt = now
        cancelledIds.add(job.id)
        pending.add(job.id)
        pending.add(job.sessionId)
        this.pushNote(job.sessionId, `Background task ${formatJobReference(job)} cancelled.`)
        cancelledCount += 1
      }
    }
  }

  public drainCompletedNote(sessionId: string): Nullable<string> {
    const notes = this.completedNotesBySession.get(sessionId)
    if (!notes || notes.isEmpty) return null

    this.completedNotesBySession.delete(sessionId)
    return buildCompletedNote(notes)
  }

  private finish(
    id: string,
    status: Exclude<KernelBackgroundJobStatus, 'running' | 'cancelled'>,
    input: {
      result?: string
      error?: string
      note(job: KernelBackgroundJob): string
    }
  ): KernelBackgroundJob {
    const job = this.requireRunning(id)
    job.status = status
    job.completedAt = this.now()
    if (input.result?.trim()) {
      job.result = input.result.trim()
    }
    if (input.error?.trim()) {
      job.error = input.error.trim()
    }
    this.pushNote(job.sessionId, input.note(job))
    return cloneJob(job)
  }

  private requireRunning(id: string): KernelBackgroundJob {
    const job = this.requireJob(id)
    if (job.status !== 'running') {
      throw new Error(`Kernel background job "${id}" is already ${job.status}`)
    }
    return job
  }

  private requireJob(id: string): KernelBackgroundJob {
    const job = this.jobs.get(id)
    if (!job) {
      throw new Error(`Kernel background job "${id}" does not exist`)
    }
    return job
  }

  private outputForSession(
    sessionId: string,
    id: string,
    input: { consume: boolean }
  ): Nullable<KernelBackgroundJobOutputSnapshot> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) return null

    const job = this.jobs.get(id)
    if (!job || job.sessionId !== normalizedSessionId) return null

    const fullOutput = this.outputByJob.get(id) ?? ''
    const offset = input.consume ? (this.outputReadOffsetByJob.get(id) ?? 0) : 0
    const output = fullOutput.slice(offset)
    if (input.consume) {
      this.outputReadOffsetByJob.set(id, fullOutput.length)
    }

    const snapshot: KernelBackgroundJobOutputSnapshot = {
      id: job.id,
      sessionId: job.sessionId,
      kind: job.kind,
      label: job.label,
      status: job.status,
      output,
    }
    if (job.parentSessionId) {
      snapshot.parentSessionId = job.parentSessionId
    }
    return snapshot
  }

  private pushNote(sessionId: string, note: string): void {
    const notes = this.completedNotesBySession.get(sessionId) ?? []
    notes.push(note)
    this.completedNotesBySession.set(sessionId, notes)
  }

  private matchesCancelLineage(job: KernelBackgroundJob, pending: ReadonlySet<string>): boolean {
    if (pending.has(job.id)) return true
    if (pending.has(job.sessionId)) return true
    return isPresent(job.parentSessionId) && pending.has(job.parentSessionId)
  }
}

function buildCompletedNote(notes: string[]): Nullable<string> {
  if (notes.isEmpty) return null

  const body = notes.map((note) => note.trim()).filter(Boolean).join('; ')
  if (body.isBlank) return null

  const separator = /[.!?]$/u.test(body) ? ' ' : '. '
  return `Background job updates since your last message: ${body}${separator}Read their output or cancel still-running tasks if you need more detail.`
}

function formatJobReference(job: Pick<KernelBackgroundJob, 'id' | 'label'>): string {
  return `"${job.label}" [${job.id}]`
}

function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1_000))
  return `${seconds}s`
}

function trimOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return toOptional(trimmed)
}

export { KernelBackgroundJobManager }
