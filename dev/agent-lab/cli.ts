#!/usr/bin/env bun
// 用途：审计真实 Desktop 任务、记录用户结论、固化可复现案例，并显式复跑单个案例。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  readRealTaskCase,
  readRealTaskRecord,
  writeRealTaskBundle,
  writeRealTaskCase,
  writeRunArchive,
} from '@velaros-ai/agent-lab/archive'
import type { JobSpec, JourneySpec, RunArchive } from '@velaros-ai/agent-lab/protocol'
import { parseJobSpec } from '@velaros-ai/agent-lab/protocol'
import { createRunReportModel, renderReportHtml } from '@velaros-ai/agent-lab/report'
import { createMatrixJob, runJob, runJourney } from '@velaros-ai/agent-lab/runner'
import {
  auditRealTask,
  classifyRunArchiveOutcome,
  promoteRealTaskCase,
  type RealTaskAcceptanceContract,
  RealTaskAcceptanceContractSchema,
  type RealTaskCase,
  type RealTaskRecord,
  type RunArchiveOutcome,
  summarizeRealTaskCoverage,
} from '@velaros-ai/agent-lab/workload'

import { DesktopJourneyCatalog } from './Catalog'
import { applyCleanup, describePlan, desktopAppRunning, planCleanup } from './Cleanup'
import { type DesktopExecutorId, DesktopExecutorIds } from './Driver'
import { captureRealTaskRecord, defaultRealTaskOutput } from './RealTaskCapture'
import { replayJourney } from './ReplayJourney'
import { createAgentLabRuntime } from './Runtime'
import { DesktopRealTaskCatalog, getDesktopRealTask } from './TaskCatalog'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

interface Arguments {
  readonly command: string
  readonly flags: Readonly<Record<string, string | true>>
}

interface BatchEntry {
  readonly taskId: string
  readonly outcome: RunArchiveOutcome['outcome']
  readonly attempts: number
  readonly output: string | null
  readonly detail: string
  readonly updatedAt: number
}

interface BatchLedger {
  readonly schema: 'velaros/agent-lab-batch@1'
  readonly surface: RealTaskCase['surface']
  readonly executorId: DesktopExecutorId
  readonly createdAt: number
  readonly updatedAt: number
  readonly entries: Readonly<Record<string, BatchEntry>>
}

function parseArguments(argv: readonly string[]): Arguments {
  const [command = 'help', ...rest] = argv
  const flags: Record<string, string | true> = {}
  for (let index = 0; index < rest.length; index += 1) {
    const item = rest[index]!
    if (!item.startsWith('--')) throw new Error(`Unexpected positional argument: ${item}`)
    const [name, inline] = item.slice(2).split('=', 2)
    const next = rest[index + 1]
    if (inline !== undefined) flags[name] = inline
    else if (next && !next.startsWith('--')) {
      flags[name] = next
      index += 1
    } else flags[name] = true
  }
  return { command, flags }
}

function optionalFlag(arguments_: Arguments, name: string): string | undefined {
  const value = arguments_.flags[name]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function requiredFlag(arguments_: Arguments, name: string): string {
  const value = optionalFlag(arguments_, name)
  if (!value) throw new Error(`--${name} is required`)
  return value
}

function booleanFlag(arguments_: Arguments, name: string): boolean {
  return arguments_.flags[name] === true
}

function integerFlag(arguments_: Arguments, name: string, fallback: number): number {
  const value = optionalFlag(arguments_, name)
  if (!value) return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`--${name} must be a non-negative integer`)
  return parsed
}

function safeSegment(value: string): string {
  const result = value.replaceAll(/[^a-zA-Z0-9._-]/g, '-').slice(0, 160)
  if (!result) throw new Error('Identifier contains no safe characters')
  return result
}

async function jsonFile(path: string): Promise<unknown> {
  return JSON.parse(await readFile(resolve(path), 'utf8'))
}

async function acceptanceFile(path?: string): Promise<readonly RealTaskAcceptanceContract[]> {
  if (!path) return []
  const value = await jsonFile(path)
  const contracts = Array.isArray(value)
    ? value
    : value &&
        typeof value === 'object' &&
        Array.isArray((value as { acceptance?: unknown }).acceptance)
      ? (value as { acceptance: unknown[] }).acceptance
      : null
  if (!contracts) throw new Error('Acceptance file must be an array or { "acceptance": [...] }')
  return contracts.map((contract) => RealTaskAcceptanceContractSchema.parse(contract))
}

function feedbackPath(sessionId: string, runId: string): string {
  return resolve(
    DesktopRoot,
    'artifacts/agent-lab/real-task-feedback',
    safeSegment(sessionId),
    `${safeSegment(runId)}.json`
  )
}

async function readFeedback(
  sessionId: string,
  runId: string,
  explicitPath?: string
): Promise<RealTaskRecord['evidence']['userFeedback']> {
  const path = explicitPath ? resolve(explicitPath) : feedbackPath(sessionId, runId)
  const value = await jsonFile(path).catch(() => null)
  if (!value || typeof value !== 'object') return null
  const verdict = (value as { verdict?: unknown }).verdict
  const detail = (value as { detail?: unknown }).detail
  const recordedAt = (value as { recordedAt?: unknown }).recordedAt
  if (
    (verdict !== 'accepted' && verdict !== 'rejected') ||
    typeof detail !== 'string' ||
    typeof recordedAt !== 'number'
  ) {
    throw new Error(`Invalid feedback record: ${path}`)
  }
  return { verdict, detail, recordedAt }
}

async function audit(arguments_: Arguments): Promise<void> {
  const sessionId = requiredFlag(arguments_, 'session')
  const runId = optionalFlag(arguments_, 'run')
  const acceptance = await acceptanceFile(optionalFlag(arguments_, 'acceptance'))
  const explicitFeedback = optionalFlag(arguments_, 'feedback')
  let feedback = explicitFeedback
    ? await readFeedback(sessionId, runId ?? 'latest', explicitFeedback)
    : runId
      ? await readFeedback(sessionId, runId)
      : null
  let record = await captureRealTaskRecord({
    sessionId,
    runId,
    acceptance,
    feedback,
    includeContent: booleanFlag(arguments_, 'include-content'),
  })
  if (!explicitFeedback && !runId) {
    feedback = await readFeedback(sessionId, record.task.runId)
    if (feedback) {
      record = await captureRealTaskRecord({
        sessionId,
        runId: record.task.runId,
        acceptance,
        feedback,
        includeContent: booleanFlag(arguments_, 'include-content'),
      })
    }
  }
  const assessment = auditRealTask(record)
  const output = resolve(optionalFlag(arguments_, 'output') ?? defaultRealTaskOutput(record))
  const written = await writeRealTaskBundle(output, record, assessment)
  process.stdout.write(
    `${JSON.stringify({ recordId: record.id, outcome: assessment.outcome, health: assessment.health, verdict: assessment.verdict, findings: assessment.findings, metrics: assessment.metrics, ...written }, null, 2)}\n`
  )
  if (assessment.verdict === 'verified-fail') process.exitCode = 1
}

async function feedback(arguments_: Arguments): Promise<void> {
  const sessionId = requiredFlag(arguments_, 'session')
  const runId = requiredFlag(arguments_, 'run')
  const verdict = requiredFlag(arguments_, 'verdict')
  if (verdict !== 'accepted' && verdict !== 'rejected') {
    throw new Error('--verdict must be accepted or rejected')
  }
  const target = resolve(optionalFlag(arguments_, 'output') ?? feedbackPath(sessionId, runId))
  await mkdir(dirname(target), { recursive: true })
  await writeFile(
    target,
    `${JSON.stringify({ schema: 'agent-lab/real-task-feedback@1', sessionId, runId, verdict, detail: optionalFlag(arguments_, 'detail') ?? '', recordedAt: Date.now() }, null, 2)}\n`,
    'utf8'
  )
  process.stdout.write(`${target}\n`)
}

async function promote(arguments_: Arguments): Promise<void> {
  const record = await readRealTaskRecord(requiredFlag(arguments_, 'record'))
  const acceptance = await acceptanceFile(requiredFlag(arguments_, 'acceptance'))
  const id = safeSegment(requiredFlag(arguments_, 'case-id'))
  const kind = optionalFlag(arguments_, 'workspace-kind') ?? 'git'
  if (kind !== 'git' && kind !== 'archive' && kind !== 'manual') {
    throw new Error('--workspace-kind must be git, archive, or manual')
  }
  const promptFile = optionalFlag(arguments_, 'prompt-file')
  const prompt = promptFile ? (await readFile(resolve(promptFile), 'utf8')).trim() : undefined
  const sourcePath =
    optionalFlag(arguments_, 'source-path') ?? record.task.workspaceRoot ?? undefined
  if (!sourcePath)
    throw new Error('--source-path is required when the record has no workspace root')
  const reference = requiredFlag(arguments_, 'reference')
  const taskCase = promoteRealTaskCase(record, {
    id,
    prompt,
    workspace: {
      adapter: 'desktop-directory-snapshot',
      parameters: { kind, sourcePath: resolve(sourcePath) },
      reference,
      digest: optionalFlag(arguments_, 'digest') ?? null,
    },
    coverage: {
      capability: requiredFlag(arguments_, 'capability'),
      objective: requiredFlag(arguments_, 'objective'),
      archetype: 'recover',
      dataShapes: ['mixed'],
      risk: 'reversible-write',
      lifecycle: 'multi-step',
      path: 'failure-recovery',
      interaction: 'autonomous',
      modelRequirement: 'text',
      dailyWeight: 1,
    },
    acceptance,
    privacy: {
      classification: booleanFlag(arguments_, 'shareable') ? 'shareable' : 'redacted',
      reviewNote:
        optionalFlag(arguments_, 'review-note') ?? 'Prompt and acceptance reviewed locally.',
    },
    labels: (optionalFlag(arguments_, 'labels') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  })
  const output = resolve(
    optionalFlag(arguments_, 'output') ?? join(DesktopRoot, 'dev/agent-lab/cases', `${id}.json`)
  )
  process.stdout.write(`${await writeRealTaskCase(output, taskCase)}\n`)
}

function executor(arguments_: Arguments): DesktopExecutorId {
  const id = optionalFlag(arguments_, 'executor') ?? 'velar-internal'
  if (!DesktopExecutorIds.includes(id as DesktopExecutorId))
    throw new Error(`Unknown executor: ${id}`)
  return id as DesktopExecutorId
}

function jobFor(
  journey: JourneySpec,
  executorId: DesktopExecutorId,
  suiteId: string,
  output: string
): JobSpec {
  return parseJobSpec(
    createMatrixJob({
      id: `${safeSegment(suiteId)}-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`,
      suiteId,
      journeyIds: [{ id: journey.id, version: journey.version }],
      executorIds: [executorId],
      replicates: 1,
      seed: 1,
      concurrency: 1,
      archiveDirectory: resolve(output),
    })
  )
}

async function execute(job: JobSpec, journey: JourneySpec): Promise<readonly RunArchive[]> {
  const runtime = await createAgentLabRuntime([journey])
  await mkdir(job.archiveDirectory, { recursive: true })
  await writeFile(
    resolve(job.archiveDirectory, 'job.json'),
    `${JSON.stringify(job, null, 2)}\n`,
    'utf8'
  )
  const archives = await runJob(job, {
    resolveDriver: (trial) => runtime.resolveDriver(trial),
    runTrial: async (trial, driver) =>
      runJourney({
        jobId: job.id,
        suiteId: job.suiteId,
        trial,
        journey: await runtime.getJourney(trial),
        driver,
        detectors: runtime.detectors,
        verifiers: runtime.verifiers,
        workspaceRoot: runtime.workspaceRoot,
        sourceCommit: runtime.sourceCommit,
        consumerCommit: runtime.consumerCommit,
      }),
    onArchive: (archive) => writeRunArchive(job.archiveDirectory, archive).then(() => undefined),
  })
  await writeFile(
    resolve(job.archiveDirectory, 'report.html'),
    renderReportHtml(archives.map(createRunReportModel), { generatedAt: Date.now() }),
    'utf8'
  )
  return archives
}

async function probe(arguments_: Arguments): Promise<void> {
  const journey = DesktopJourneyCatalog[0]!
  const output = resolve(
    optionalFlag(arguments_, 'output') ??
      join(
        DesktopRoot,
        'artifacts/agent-lab/probes',
        new Date().toISOString().replaceAll(/[:.]/g, '-')
      )
  )
  const job = jobFor(journey, executor(arguments_), 'driver-probe', output)
  if (booleanFlag(arguments_, 'plan')) {
    process.stdout.write(`${JSON.stringify(job, null, 2)}\n`)
    return
  }
  const archives = await execute(job, journey)
  process.stdout.write(`${JSON.stringify({ runs: archives.length, output }, null, 2)}\n`)
}

async function replay(arguments_: Arguments): Promise<void> {
  const taskCase = await readRealTaskCase(requiredFlag(arguments_, 'case'))
  const journey = replayJourney(taskCase)
  const output = resolve(
    optionalFlag(arguments_, 'output') ??
      join(DesktopRoot, 'artifacts/agent-lab/replays', `${taskCase.id}-${Date.now()}`)
  )
  const job = jobFor(journey, executor(arguments_), 'real-task-replay', output)
  if (booleanFlag(arguments_, 'plan')) {
    process.stdout.write(`${JSON.stringify({ job, journey }, null, 2)}\n`)
    return
  }
  const archives = await execute(job, journey)
  process.stdout.write(`${JSON.stringify({ runs: archives.length, output }, null, 2)}\n`)
}

async function runCuratedTask(arguments_: Arguments): Promise<void> {
  const taskCase = getDesktopRealTask(requiredFlag(arguments_, 'task'))
  const journey = replayJourney(taskCase)
  const output = resolve(
    optionalFlag(arguments_, 'output') ??
      join(DesktopRoot, 'artifacts/agent-lab/runs', `${taskCase.id}-${Date.now()}`)
  )
  const job = jobFor(journey, executor(arguments_), 'curated-real-task', output)
  if (booleanFlag(arguments_, 'plan')) {
    process.stdout.write(`${JSON.stringify({ job, journey, origin: taskCase.origin }, null, 2)}\n`)
    return
  }
  const archives = await execute(job, journey)
  process.stdout.write(
    `${JSON.stringify({ runs: archives.length, task: taskCase.id, output }, null, 2)}\n`
  )
}

async function writeBatchLedger(path: string, ledger: BatchLedger): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8')
}

async function readBatchLedger(
  path: string,
  surface: RealTaskCase['surface'],
  executorId: DesktopExecutorId
): Promise<BatchLedger> {
  const value = await jsonFile(path).catch(() => null)
  if (!value) {
    const now = Date.now()
    return {
      schema: 'velaros/agent-lab-batch@1',
      surface,
      executorId,
      createdAt: now,
      updatedAt: now,
      entries: {},
    }
  }
  if (
    typeof value !== 'object' ||
    (value as { schema?: unknown }).schema !== 'velaros/agent-lab-batch@1' ||
    (value as { surface?: unknown }).surface !== surface ||
    (value as { executorId?: unknown }).executorId !== executorId
  ) {
    throw new Error(`Batch ledger identity does not match ${surface}/${executorId}: ${path}`)
  }
  return value as BatchLedger
}

function coverageSummary(
  cases: readonly RealTaskCase[],
  entries: Readonly<Record<string, BatchEntry>>
) {
  return summarizeRealTaskCoverage(
    cases,
    Object.values(entries).flatMap((entry) =>
      cases.some((taskCase) => taskCase.id === entry.taskId)
        ? [{ caseId: entry.taskId, outcome: entry.outcome }]
        : []
    )
  )
}

async function coverage(arguments_: Arguments): Promise<void> {
  const surface = optionalFlag(arguments_, 'surface')
  if (surface && surface !== 'system' && surface !== 'project' && surface !== 'browser') {
    throw new Error('--surface must be system, project, or browser')
  }
  const cases = surface
    ? DesktopRealTaskCatalog.filter((taskCase) => taskCase.surface === surface)
    : DesktopRealTaskCatalog
  const batchPath = optionalFlag(arguments_, 'batch')
  const entries = batchPath
    ? ((await jsonFile(resolve(batchPath))) as { entries?: Record<string, BatchEntry> }).entries ?? {}
    : {}
  const dimensions = {
    archetypes: [...new Set(cases.map((taskCase) => taskCase.coverage.archetype))].sort(),
    dataShapes: [...new Set(cases.flatMap((taskCase) => taskCase.coverage.dataShapes))].sort(),
    risks: [...new Set(cases.map((taskCase) => taskCase.coverage.risk))].sort(),
    lifecycles: [...new Set(cases.map((taskCase) => taskCase.coverage.lifecycle))].sort(),
    paths: [...new Set(cases.map((taskCase) => taskCase.coverage.path))].sort(),
    interactions: [...new Set(cases.map((taskCase) => taskCase.coverage.interaction))].sort(),
    modelRequirements: [...new Set(cases.map((taskCase) => taskCase.coverage.modelRequirement))].sort(),
  }
  process.stdout.write(
    `${JSON.stringify({ cases: cases.length, dimensions, summary: coverageSummary(cases, entries) }, null, 2)}\n`
  )
}

async function batch(arguments_: Arguments): Promise<void> {
  const surface = requiredFlag(arguments_, 'surface')
  if (surface !== 'system' && surface !== 'project' && surface !== 'browser') {
    throw new Error('--surface must be system, project, or browser')
  }
  const executorId = executor(arguments_)
  const directory = resolve(
    optionalFlag(arguments_, 'resume') ??
      optionalFlag(arguments_, 'output') ??
      join(DesktopRoot, 'artifacts/agent-lab/batches', `${surface}-${Date.now()}`)
  )
  const ledgerPath = join(directory, 'batch.json')
  let ledger = await readBatchLedger(ledgerPath, surface, executorId)
  const cases = DesktopRealTaskCatalog.filter((taskCase) => taskCase.surface === surface)
  const only = optionalFlag(arguments_, 'only') ?? 'not-pass'
  if (only !== 'pending' && only !== 'failed' && only !== 'not-pass' && only !== 'all') {
    throw new Error('--only must be pending, failed, not-pass, or all')
  }
  const start = integerFlag(arguments_, 'start', 0)
  const limit = integerFlag(arguments_, 'limit', cases.length)
  const selected = cases
    .filter((taskCase) => {
      const outcome = ledger.entries[taskCase.id]?.outcome
      if (only === 'all') return true
      if (only === 'pending') return !outcome
      if (only === 'failed') return outcome === 'fail'
      return outcome !== 'pass'
    })
    .slice(start, start + limit)
  if (booleanFlag(arguments_, 'plan')) {
    process.stdout.write(
      `${JSON.stringify({ surface, executorId, directory, selected: selected.map((taskCase) => taskCase.id) }, null, 2)}\n`
    )
    return
  }
  await mkdir(directory, { recursive: true })
  for (const [index, taskCase] of selected.entries()) {
    const taskOutput = join(directory, 'runs', `${String(index + start + 1).padStart(3, '0')}-${taskCase.id}`)
    let outcome: RunArchiveOutcome['outcome'] = 'void'
    let detail = 'run did not produce an archive'
    try {
      const journey = replayJourney(taskCase)
      const archives = await execute(
        jobFor(journey, executorId, `${surface}-real-task-batch`, taskOutput),
        journey
      )
      const result = archives[0]
      if (result) ({ outcome, detail } = classifyRunArchiveOutcome(result))
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error)
    }
    const previous = ledger.entries[taskCase.id]
    ledger = {
      ...ledger,
      updatedAt: Date.now(),
      entries: {
        ...ledger.entries,
        [taskCase.id]: {
          taskId: taskCase.id,
          outcome,
          attempts: (previous?.attempts ?? 0) + 1,
          output: taskOutput,
          detail,
          updatedAt: Date.now(),
        },
      },
    }
    await writeBatchLedger(ledgerPath, ledger)
    const summary = coverageSummary(cases, ledger.entries)[0]
    process.stdout.write(
      `[${index + 1}/${selected.length}] ${taskCase.id}: ${outcome}; verifiedCoverage=${((summary?.verifiedCoverage ?? 0) * 100).toFixed(1)}%\n`
    )
  }
  const summary = coverageSummary(cases, ledger.entries)
  await writeFile(join(directory, 'coverage.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
  process.stdout.write(`${JSON.stringify({ directory, selected: selected.length, summary }, null, 2)}\n`)
}

async function clean(arguments_: Arguments): Promise<void> {
  const ids = new Set((optionalFlag(arguments_, 'ids') ?? '').split(',').filter(Boolean))
  const plan = await planCleanup(ids)
  process.stdout.write(describePlan(plan))
  if (!booleanFlag(arguments_, 'apply')) {
    process.stdout.write('\n预览模式。确认目标后加 --apply；运行中的 app 必须先停止。\n')
    return
  }
  if (await desktopAppRunning()) throw new Error('app 正在运行，拒绝修改会话注册表。')
  process.stdout.write(`${JSON.stringify(await applyCleanup(plan), null, 2)}\n`)
}

function list(): void {
  const tasks = DesktopRealTaskCatalog.map(
    (task) => `  ${task.id}@${task.version}  ${task.title}`
  ).join('\n')
  process.stdout.write(
    `VelarOS Desktop Agent Lab\n\n默认评测来源：真实用户任务、计划任务和 hook 任务。\n定制真题（仅显式运行）：\n${tasks}\n基础设施探针：desktop-driver-probe（仅显式运行）。\n执行体：${DesktopExecutorIds.join(
      ', '
    )}\n`
  )
}

function help(): void {
  process.stdout.write(`VelarOS Desktop Agent Lab

Commands:
  audit    --session ID [--run ID] [--acceptance FILE] [--feedback FILE] [--include-content] [--output DIR]
  feedback --session ID --run ID --verdict accepted|rejected [--detail TEXT]
  promote  --record FILE --acceptance FILE --case-id ID --source-path DIR --reference REF --capability ID --objective TEXT [--prompt-file FILE]
  run      --task ID [--executor velar-internal|codex|claude-code] [--plan] [--output DIR]
  replay   --case FILE [--executor velar-internal|codex|claude-code] [--plan] [--output DIR]
  batch    --surface system|project|browser [--executor ...] [--resume DIR] [--only pending|failed|not-pass|all] [--start N] [--limit N] [--plan]
  coverage [--surface system|project|browser] [--batch DIR/batch.json]
  probe    [--executor ...] [--plan] [--output DIR]  仅诊断驱动链，不是产品回归门
  list
  clean    [--ids a,b] [--apply]
`)
}

async function main(): Promise<void> {
  const arguments_ = parseArguments(process.argv.slice(2))
  if (
    arguments_.command === 'help' ||
    arguments_.command === '--help' ||
    arguments_.command === '-h'
  )
    return help()
  if (arguments_.command === 'list') return list()
  if (arguments_.command === 'audit') return audit(arguments_)
  if (arguments_.command === 'feedback') return feedback(arguments_)
  if (arguments_.command === 'promote') return promote(arguments_)
  if (arguments_.command === 'run') return runCuratedTask(arguments_)
  if (arguments_.command === 'replay') return replay(arguments_)
  if (arguments_.command === 'batch') return batch(arguments_)
  if (arguments_.command === 'coverage') return coverage(arguments_)
  if (arguments_.command === 'probe') return probe(arguments_)
  if (arguments_.command === 'clean') return clean(arguments_)
  throw new Error(`Unknown command: ${arguments_.command}`)
}

main().catch((error) => {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
  process.stderr.write(`${detail}\n`)
  process.exitCode = 1
})
