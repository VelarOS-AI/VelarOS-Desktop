import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import type { RealTaskCase, RunArchiveOutcome } from '@velaros-ai/agent-lab/workload'
import {
  type CampaignEvidence,
  type CampaignFailureRecord,
  reconcileCampaignProof,
  recordCampaignFailure,
  recordCampaignProof,
  type RootCauseClass,
  selectAdaptiveCampaignTasks,
} from '@velaros-ai/agent-lab/workload'

import type { DesktopExecutorId } from './Driver'
import { replayJourney } from './ReplayJourney'

const CampaignLeaseDirectoryName = '.campaign-write-lock'

interface CampaignLeaseOwner {
  readonly pid: number
  readonly token: string
  readonly startedAt: number
}

export interface CampaignLease {
  readonly path: string
  readonly owner: CampaignLeaseOwner
  release(): Promise<void>
}

interface CampaignLeaseOptions {
  readonly pid?: number
  readonly now?: number
  readonly isProcessAlive?: (pid: number) => boolean
}

function errorCode(error: unknown): string | null {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code)
    : null
}

function defaultProcessIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

async function readCampaignLeaseOwner(path: string): Promise<CampaignLeaseOwner | null> {
  try {
    const value = JSON.parse(
      await readFile(join(path, 'owner.json'), 'utf8')
    ) as Partial<CampaignLeaseOwner>
    return Number.isInteger(value.pid) &&
      value.pid! > 0 &&
      typeof value.token === 'string' &&
      value.token.length > 0 &&
      typeof value.startedAt === 'number' &&
      Number.isFinite(value.startedAt)
      ? { pid: value.pid!, token: value.token, startedAt: value.startedAt }
      : null
  } catch {
    return null
  }
}

async function acquireWriteLease(
  path: string,
  resource: string,
  options: CampaignLeaseOptions = {}
): Promise<CampaignLease> {
  const pid = options.pid ?? process.pid
  const isProcessAlive = options.isProcessAlive ?? defaultProcessIsAlive
  await mkdir(dirname(path), { recursive: true })

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const owner: CampaignLeaseOwner = {
      pid,
      token: randomUUID(),
      startedAt: options.now ?? Date.now(),
    }
    try {
      await mkdir(path)
      await writeFile(join(path, 'owner.json'), `${JSON.stringify(owner, null, 2)}\n`, 'utf8')
      return {
        path,
        owner,
        release: async () => {
          const current = await readCampaignLeaseOwner(path)
          if (current?.token !== owner.token) return
          await rm(path, { recursive: true, force: true })
        },
      }
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        await rm(path, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
      const current = await readCampaignLeaseOwner(path)
      if (!current) {
        throw new Error(`Agent Lab write lease is being acquired or is unreadable: ${path}`, {
          cause: error,
        })
      }
      if (isProcessAlive(current.pid)) {
        throw new Error(
          `Agent Lab resource already has an active writer (pid ${current.pid}, since ${new Date(current.startedAt).toISOString()}): ${resource}`,
          { cause: error }
        )
      }
      await rm(path, { recursive: true, force: true })
    }
  }
  throw new Error(`Failed to acquire Agent Lab write lease: ${resource}`)
}

/**
 * A campaign ledger is a single-writer journal. The directory lease prevents two
 * live runners (or a runner and a rebase) from spending quota and overwriting the
 * same in-memory snapshot. Dead-process leases are recovered on the next run.
 */
export async function acquireCampaignLease(
  directory: string,
  options: CampaignLeaseOptions = {}
): Promise<CampaignLease> {
  return acquireWriteLease(join(directory, CampaignLeaseDirectoryName), directory, options)
}

export async function acquireMistakeNotebookLease(
  notebookPath: string,
  options: CampaignLeaseOptions = {}
): Promise<CampaignLease> {
  const path = join(dirname(notebookPath), `.${basename(notebookPath)}.write-lock`)
  return acquireWriteLease(path, notebookPath, options)
}

/**
 * Every campaign mutates two journals: its private ledger and the shared mistake
 * notebook. Always lock the shared notebook first so campaigns in different
 * directories cannot lose proof updates or deadlock while acquiring both locks.
 */
export async function acquireCampaignStateLease(
  directory: string,
  notebookPath: string,
  options: CampaignLeaseOptions = {}
): Promise<CampaignLease> {
  const notebook = await acquireMistakeNotebookLease(notebookPath, options)
  try {
    const campaign = await acquireCampaignLease(directory, options)
    return {
      path: `${notebook.path};${campaign.path}`,
      owner: notebook.owner,
      release: async () => {
        await campaign.release()
        await notebook.release()
      },
    }
  } catch (error) {
    await notebook.release()
    throw error
  }
}

export interface CampaignEntry extends CampaignEvidence {
  readonly taskDigest: string
  readonly attempts: number
  readonly output: string | null
  readonly detail: string
  readonly provider: string | null
  readonly model: string | null
}

export interface CampaignLedger {
  readonly schema: 'velaros/agent-lab-campaign@2'
  readonly surface: RealTaskCase['surface']
  readonly executorId: DesktopExecutorId
  readonly runtimeDigest: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly entries: Readonly<Record<string, CampaignEntry>>
  readonly rebases?: readonly CampaignRebase[]
}

export interface CampaignRebase {
  readonly fromRuntimeDigest: string
  readonly toRuntimeDigest: string
  readonly reason: string
  readonly droppedTaskIds: readonly string[]
  readonly updatedAt: number
}

export interface MistakeEvidence {
  readonly taskId: string
  readonly taskDigest: string
  readonly runtimeDigest: string
  readonly outcome: 'pass' | 'fail'
  readonly updatedAt: number
}

export interface MistakeNotebook {
  readonly schema: 'velaros/agent-lab-mistakes@2'
  readonly surface: RealTaskCase['surface']
  readonly executorId: DesktopExecutorId
  readonly createdAt: number
  readonly updatedAt: number
  readonly failures: readonly CampaignFailureRecord[]
  /** Current-runtime proof shared across every batch/campaign for this surface. */
  readonly evidence: Readonly<Record<string, MistakeEvidence>>
}

export function createCampaignLedger(input: {
  surface: RealTaskCase['surface']
  executorId: DesktopExecutorId
  runtimeDigest: string
  now: number
}): CampaignLedger {
  return {
    schema: 'velaros/agent-lab-campaign@2',
    surface: input.surface,
    executorId: input.executorId,
    runtimeDigest: input.runtimeDigest,
    createdAt: input.now,
    updatedAt: input.now,
    entries: {},
    rebases: [],
  }
}

export function rebaseCampaignLedger(input: {
  ledger: CampaignLedger
  cases: readonly RealTaskCase[]
  runtimeDigest: string
  reason: string
  dropTaskIds?: ReadonlySet<string>
  now: number
}): CampaignLedger {
  const tasks = new Map(input.cases.map((task) => [task.id, task]))
  const entries: Record<string, CampaignEntry> = {}
  const droppedTaskIds = new Set(input.dropTaskIds ?? [])
  for (const entry of Object.values(input.ledger.entries)) {
    const task = tasks.get(entry.taskId)
    if (!task || entry.outcome !== 'pass' || droppedTaskIds.has(entry.taskId)) {
      droppedTaskIds.add(entry.taskId)
      continue
    }
    const digest = taskDigest(task)
    if (entry.taskDigest !== digest) {
      droppedTaskIds.add(entry.taskId)
      continue
    }
    entries[entry.taskId] = {
      ...entry,
      taskDigest: digest,
      taskRevision: taskRevision(digest),
    }
  }
  return {
    ...input.ledger,
    runtimeDigest: input.runtimeDigest,
    updatedAt: input.now,
    entries,
    rebases: [
      ...(input.ledger.rebases ?? []),
      {
        fromRuntimeDigest: input.ledger.runtimeDigest,
        toRuntimeDigest: input.runtimeDigest,
        reason: input.reason,
        droppedTaskIds: [...droppedTaskIds].sort(),
        updatedAt: input.now,
      },
    ],
  }
}

export function createMistakeNotebook(input: {
  surface: RealTaskCase['surface']
  executorId: DesktopExecutorId
  now: number
}): MistakeNotebook {
  return {
    schema: 'velaros/agent-lab-mistakes@2',
    surface: input.surface,
    executorId: input.executorId,
    createdAt: input.now,
    updatedAt: input.now,
    failures: [],
    evidence: {},
  }
}

export function normalizeMistakeNotebook(
  value: unknown,
  input: {
    surface: RealTaskCase['surface']
    executorId: DesktopExecutorId
    now: number
  }
): MistakeNotebook {
  if (!value || typeof value !== 'object') return createMistakeNotebook(input)
  const candidate = value as Partial<Omit<MistakeNotebook, 'schema'>> & {
    schema?: string
    failures?: readonly CampaignFailureRecord[]
  }
  if (
    (candidate.schema !== 'velaros/agent-lab-mistakes@1' &&
      candidate.schema !== 'velaros/agent-lab-mistakes@2') ||
    candidate.surface !== input.surface ||
    candidate.executorId !== input.executorId ||
    !Array.isArray(candidate.failures)
  ) {
    throw new Error('Mistake notebook identity does not match the current surface or executor')
  }
  return {
    schema: 'velaros/agent-lab-mistakes@2',
    surface: input.surface,
    executorId: input.executorId,
    createdAt:
      typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
        ? candidate.createdAt
        : input.now,
    updatedAt: input.now,
    failures: candidate.failures,
    evidence:
      candidate.schema === 'velaros/agent-lab-mistakes@2' &&
      candidate.evidence &&
      typeof candidate.evidence === 'object'
        ? candidate.evidence
        : {},
  }
}

export function reconcileMistakeNotebook(input: {
  notebook: MistakeNotebook
  ledger: CampaignLedger
  cases: readonly RealTaskCase[]
  now: number
}): MistakeNotebook {
  const tasks = new Map(input.cases.map((task) => [task.id, task]))
  const evidence: Record<string, MistakeEvidence> = {}
  for (const entry of Object.values(input.notebook.evidence)) {
    const task = tasks.get(entry.taskId)
    if (
      task &&
      entry.runtimeDigest === input.ledger.runtimeDigest &&
      entry.taskDigest === taskDigest(task)
    ) {
      evidence[entry.taskId] = entry
    }
  }
  for (const entry of Object.values(input.ledger.entries)) {
    const task = tasks.get(entry.taskId)
    if (
      !task ||
      entry.taskDigest !== taskDigest(task) ||
      (entry.outcome !== 'pass' && entry.outcome !== 'fail')
    ) {
      continue
    }
    const previous = evidence[entry.taskId]
    if (previous && previous.updatedAt > entry.updatedAt) continue
    evidence[entry.taskId] = {
      taskId: entry.taskId,
      taskDigest: entry.taskDigest,
      runtimeDigest: input.ledger.runtimeDigest,
      outcome: entry.outcome,
      updatedAt: entry.updatedAt,
    }
  }
  const currentPassingTaskIds = new Set(
    Object.values(evidence)
      .filter((entry) => entry.outcome === 'pass')
      .map((entry) => entry.taskId)
  )
  const failures = input.notebook.failures.map((failure) =>
    reconcileCampaignProof(failure, currentPassingTaskIds)
  )
  const failuresUnchanged = failures.every(
    (failure, index) =>
      failure.state === input.notebook.failures[index]?.state &&
      failure.passedProofTaskIds.length ===
        input.notebook.failures[index]?.passedProofTaskIds.length &&
      failure.passedProofTaskIds.every(
        (taskId, proofIndex) =>
          taskId === input.notebook.failures[index]?.passedProofTaskIds[proofIndex]
      )
  )
  const previousEvidence = Object.values(input.notebook.evidence)
  const evidenceUnchanged =
    previousEvidence.length === Object.keys(evidence).length &&
    previousEvidence.every((entry) => {
      const current = evidence[entry.taskId]
      return (
        current &&
        current.taskDigest === entry.taskDigest &&
        current.runtimeDigest === entry.runtimeDigest &&
        current.outcome === entry.outcome &&
        current.updatedAt === entry.updatedAt
      )
    })
  return failuresUnchanged && evidenceUnchanged
    ? input.notebook
    : { ...input.notebook, updatedAt: input.now, failures, evidence }
}

export function taskDigest(task: RealTaskCase): string {
  return createHash('sha256')
    .update(JSON.stringify(replayJourney(task)))
    .digest('hex')
}

export function taskRevision(digest: string): string {
  return digest
}

export function planCampaign(input: {
  cases: readonly RealTaskCase[]
  ledger: CampaignLedger
  notebook: MistakeNotebook
  limit: number
}) {
  return selectAdaptiveCampaignTasks({
    cases: input.cases,
    revisions: input.cases.map((task) => ({
      taskId: task.id,
      revision: taskRevision(taskDigest(task)),
    })),
    evidence: Object.values(input.ledger.entries).map((entry) => ({
      ...entry,
      taskRevision: taskRevision(entry.taskDigest),
    })),
    failures: input.notebook.failures,
    limit: input.limit,
  })
}

function failureStage(detail: string): string {
  const stage = detail.match(/^([a-z][a-z0-9-]+):\s*/iu)
  if (!stage?.[1]) return 'unspecified'
  const assertion = detail.slice(stage[0].length).match(/^([a-z][a-z0-9-]+):/iu)?.[1]
  return [stage[1], assertion]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLocaleLowerCase('en-US'))
    .join('/')
}

export function inferRootCauseClass(
  outcome: RunArchiveOutcome['outcome'],
  detail: string
): RootCauseClass {
  if (outcome === 'void') return 'environment'
  if (/(?:invalid|malformed).*(?:argument|parameter|input)|schema|validation/iu.test(detail))
    return 'parameter-validation'
  if (/unknown tool|tool.*not found|canonical|provider-safe|alias|tool name/iu.test(detail))
    return 'tool-contract'
  if (/workspace|fixture|adapter|setup failed/iu.test(detail)) return 'workspace-adapter'
  if (/stuck|timeout|timed out|stream|waiter|retry loop/iu.test(detail)) return 'runtime'
  return 'unknown'
}

export function failureKey(input: {
  task: RealTaskCase
  classification: RootCauseClass
  detail: string
}): string {
  const capability = input.task.coverage.capability
  const signature = failureStage(input.detail)
  return `${input.classification}:${capability}:${createHash('sha256').update(signature).digest('hex').slice(0, 12)}`
}

export function recordCampaignResult(input: {
  ledger: CampaignLedger
  notebook: MistakeNotebook
  task: RealTaskCase
  outcome: RunArchiveOutcome['outcome']
  detail: string
  output: string | null
  provider: string | null
  model: string | null
  now: number
}): { ledger: CampaignLedger; notebook: MistakeNotebook; failureKey: string | null } {
  const previous = input.ledger.entries[input.task.id]
  const digest = taskDigest(input.task)
  const revision = taskRevision(digest)
  let failures = [...input.notebook.failures]
  const evidence = { ...input.notebook.evidence }
  let currentFailureKey: string | null = null
  if (input.outcome === 'pass') {
    failures = failures.map((failure) => recordCampaignProof(failure, input.task.id))
  } else if (input.outcome === 'fail') {
    const classification = inferRootCauseClass(input.outcome, input.detail)
    currentFailureKey = failureKey({ task: input.task, classification, detail: input.detail })
    failures = recordCampaignFailure({
      failures,
      key: currentFailureKey,
      classification,
      capability: input.task.coverage.capability,
      taskId: input.task.id,
      detail: input.detail,
      now: input.now,
    })
  }
  if (input.outcome === 'pass' || input.outcome === 'fail') {
    evidence[input.task.id] = {
      taskId: input.task.id,
      taskDigest: digest,
      runtimeDigest: input.ledger.runtimeDigest,
      outcome: input.outcome,
      updatedAt: input.now,
    }
  }
  return {
    failureKey: currentFailureKey,
    ledger: {
      ...input.ledger,
      updatedAt: input.now,
      entries: {
        ...input.ledger.entries,
        [input.task.id]: {
          taskId: input.task.id,
          taskDigest: digest,
          taskRevision: revision,
          outcome: input.outcome,
          failureKey: currentFailureKey,
          attempts: (previous?.attempts ?? 0) + 1,
          output: input.output,
          detail: input.detail,
          provider: input.provider,
          model: input.model,
          updatedAt: input.now,
        },
      },
    },
    notebook: {
      ...input.notebook,
      updatedAt: input.now,
      failures,
      evidence,
    },
  }
}

export function assertCampaignIdentity(input: {
  ledger: CampaignLedger
  notebook: MistakeNotebook
  surface: RealTaskCase['surface']
  executorId: DesktopExecutorId
  runtimeDigest: string
}): void {
  if (
    input.ledger.schema !== 'velaros/agent-lab-campaign@2' ||
    input.ledger.surface !== input.surface ||
    input.ledger.executorId !== input.executorId ||
    input.ledger.runtimeDigest !== input.runtimeDigest
  ) {
    throw new Error(
      'Campaign ledger identity does not match the current surface, executor, or runtime'
    )
  }
  if (
    input.notebook.schema !== 'velaros/agent-lab-mistakes@2' ||
    input.notebook.surface !== input.surface ||
    input.notebook.executorId !== input.executorId
  ) {
    throw new Error('Mistake notebook identity does not match the current surface or executor')
  }
}
