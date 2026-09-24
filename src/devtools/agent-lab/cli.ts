#!/usr/bin/env bun
// 用途：审计真实 Desktop 任务、记录用户结论、固化可复现案例，并显式复跑单个案例。
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, writeFile } from 'node:fs/promises'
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
  type FailureResolutionState,
  promoteRealTaskCase,
  type RealTaskAcceptanceContract,
  RealTaskAcceptanceContractSchema,
  type RealTaskCase,
  type RealTaskRecord,
  type RootCauseClass,
  type RunArchiveOutcome,
  summarizeRealTaskCoverage,
  transitionCampaignFailure,
} from '@velaros-ai/agent-lab/workload'

import {
  createScenarioDiagnostics,
  renderScenarioDiagnosticsReport,
  type ScenarioDiagnostics,
} from './scenarios/Diagnostics'
import { sampleScenarios } from './scenarios/Sampler'
import { readCampaignAttempt } from './AttemptRecovery'
import {
  acquireCampaignStateLease,
  acquireMistakeNotebookLease,
  assertCampaignIdentity,
  type CampaignEntry,
  type CampaignLedger,
  createCampaignLedger,
  type MistakeNotebook,
  normalizeMistakeNotebook,
  planCampaign,
  rebaseCampaignLedger,
  reconcileMistakeNotebook,
  recordCampaignResult,
  taskDigest,
} from './Campaign'
import { DesktopJourneyCatalog } from './Catalog'
import { getSystemCertificationTasks } from './CertificationTasks'
import { applyCleanup, describePlan, desktopAppRunning, planCleanup } from './Cleanup'
import {
  readDesktopExecutionEvidence,
  readDesktopExecutionIssueSummary,
  readDesktopExecutionToolEvidence,
} from './DesktopExecutionEvidence'
import { type DesktopExecutorId, DesktopExecutorIds } from './Driver'
import {
  abortObservedAgentLabSession,
  type ActiveScenarioRun,
  observeAgentLab,
  readActiveScenarioRun,
  resolveObservedAbortSession,
  writeActiveScenarioRun,
} from './ExternalObservation'
import { resolveFixtureRoot } from './Fixtures'
import type { DesktopAgentLabModelSelection } from './ModelSelection'
import { resolvePlatformWorkspaceRoot } from './PlatformWorkspace'
import { evaluateAcceptance, observedToolCall } from './RealTaskAcceptance'
import { captureRealTaskRecord, defaultRealTaskOutput } from './RealTaskCapture'
import { replayJourney } from './ReplayJourney'
import { createAgentLabRuntime } from './Runtime'
import {
  createAgentLabConversationId,
  type DesktopAgentLabSessionTarget,
  sessionTargetForTask,
} from './SessionTopology'
import { DesktopRealTaskCatalog, getDesktopRealTask } from './TaskCatalog'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

interface Arguments {
  readonly command: string
  readonly flags: Readonly<Record<string, string | true>>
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
  if (!Number.isInteger(parsed) || parsed < 0)
    throw new Error(`--${name} must be a non-negative integer`)
  return parsed
}

function optionalIntegerFlag(arguments_: Arguments, name: string): number | undefined {
  const value = optionalFlag(arguments_, name)
  if (!value) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 0x7fff_ffff) {
    throw new Error(`--${name} must be an integer between 0 and 2147483647`)
  }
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
    optionalFlag(arguments_, 'output') ??
      join(DesktopRoot, 'artifacts/agent-lab/cases', `${id}.json`)
  )
  process.stdout.write(`${await writeRealTaskCase(output, taskCase)}\n`)
}

function executor(arguments_: Arguments): DesktopExecutorId {
  const id = optionalFlag(arguments_, 'executor') ?? 'velar-internal'
  if (!DesktopExecutorIds.includes(id as DesktopExecutorId))
    throw new Error(`Unknown executor: ${id}`)
  return id as DesktopExecutorId
}

function modelSelection(arguments_: Arguments): DesktopAgentLabModelSelection {
  const provider = requiredFlag(arguments_, 'provider')
  const model = requiredFlag(arguments_, 'model')
  return { provider, model }
}

function modelSelectionSuffix(selection: DesktopAgentLabModelSelection): string {
  return `-${safeSegment(selection.provider)}-${safeSegment(selection.model)}`
}

function modelSelectionDigest(selection: DesktopAgentLabModelSelection): string {
  return JSON.stringify(selection)
}

function pinJourneyModel(
  journey: JourneySpec,
  selection: DesktopAgentLabModelSelection
): JourneySpec {
  return {
    ...journey,
    legs: journey.legs.map((leg) => ({
      ...leg,
      driverParameters: {
        ...leg.driverParameters,
        config: { provider: selection.provider, model: selection.model },
      },
    })),
  }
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

async function execute(
  job: JobSpec,
  journey: JourneySpec,
  sessionTarget?: DesktopAgentLabSessionTarget
): Promise<readonly RunArchive[]> {
  const runtime = await createAgentLabRuntime([journey], { sessionTarget })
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

function summarizeExecution(archives: readonly RunArchive[]) {
  const outcomes = archives.map((archive) => classifyRunArchiveOutcome(archive))
  const passed = outcomes.length > 0 && outcomes.every((outcome) => outcome.outcome === 'pass')
  if (!passed) process.exitCode = 1
  return { runs: archives.length, passed, outcomes }
}

async function probe(arguments_: Arguments): Promise<void> {
  const selection = modelSelection(arguments_)
  const journey = pinJourneyModel(DesktopJourneyCatalog[0]!, selection)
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
    process.stdout.write(
      `${JSON.stringify({ job, journey, modelSelection: selection }, null, 2)}\n`
    )
    return
  }
  const archives = await execute(job, journey)
  process.stdout.write(`${JSON.stringify({ ...summarizeExecution(archives), output }, null, 2)}\n`)
}

async function replay(arguments_: Arguments): Promise<void> {
  const taskCase = await readRealTaskCase(requiredFlag(arguments_, 'case'))
  const selection = modelSelection(arguments_)
  const journey = replayJourney(taskCase, { modelSelection: selection })
  const executorId = executor(arguments_)
  const output = resolve(
    optionalFlag(arguments_, 'output') ??
      join(DesktopRoot, 'artifacts/agent-lab/replays', `${taskCase.id}-${Date.now()}`)
  )
  const job = jobFor(journey, executorId, 'real-task-replay', output)
  const conversationId = createAgentLabConversationId(executorId)
  if (booleanFlag(arguments_, 'plan')) {
    process.stdout.write(
      `${JSON.stringify({ job, journey, conversationId, modelSelection: selection }, null, 2)}\n`
    )
    return
  }
  const archives = await execute(job, journey, sessionTargetForTask(conversationId, taskCase))
  process.stdout.write(`${JSON.stringify({ ...summarizeExecution(archives), output }, null, 2)}\n`)
}

async function runCuratedTask(arguments_: Arguments): Promise<void> {
  const taskCase = getDesktopRealTask(requiredFlag(arguments_, 'task'))
  const selection = modelSelection(arguments_)
  const journey = replayJourney(taskCase, { modelSelection: selection })
  const executorId = executor(arguments_)
  const output = resolve(
    optionalFlag(arguments_, 'output') ??
      join(DesktopRoot, 'artifacts/agent-lab/runs', `${taskCase.id}-${Date.now()}`)
  )
  const job = jobFor(journey, executorId, 'curated-real-task', output)
  const conversationId = createAgentLabConversationId(executorId)
  if (booleanFlag(arguments_, 'plan')) {
    process.stdout.write(
      `${JSON.stringify({ job, journey, origin: taskCase.origin, conversationId, modelSelection: selection }, null, 2)}\n`
    )
    return
  }
  const archives = await execute(job, journey, sessionTargetForTask(conversationId, taskCase))
  process.stdout.write(
    `${JSON.stringify({ ...summarizeExecution(archives), task: taskCase.id, output }, null, 2)}\n`
  )
}

async function scenarioEventTrace(workspaceRoot: string): Promise<unknown> {
  return readFile(join(workspaceRoot, '.agent-lab-scenario-events.json'), 'utf8')
    .then(JSON.parse)
    .catch(() => null)
}

async function writeScenarioReports(
  directory: string,
  seed: number,
  diagnostics: readonly ScenarioDiagnostics[]
): Promise<void> {
  await Promise.all([
    writeJson(join(directory, 'scenario-diagnostics.json'), {
      schema: 'velaros/agent-lab-scenario-sample@1',
      seed,
      generatedAt: Date.now(),
      scenarios: diagnostics,
    }),
    writeFile(
      join(directory, 'scenario-report.html'),
      renderScenarioDiagnosticsReport(diagnostics, { seed, generatedAt: Date.now() }),
      'utf8'
    ),
  ])
}

async function sample(arguments_: Arguments): Promise<void> {
  const selection = modelSelection(arguments_)
  const executorId = executor(arguments_)
  const ids = (optionalFlag(arguments_, 'ids') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  const sampled = sampleScenarios({
    catalog: DesktopRealTaskCatalog,
    count: integerFlag(arguments_, 'count', 3),
    seed: optionalIntegerFlag(arguments_, 'seed'),
    ids,
  })
  const sampleId = `sample-${sampled.seed}-${Date.now()}`
  const directory = resolve(
    optionalFlag(arguments_, 'output') ??
      join(
        DesktopRoot,
        'artifacts/agent-lab/scenario-samples',
        `${sampleId}${modelSelectionSuffix(selection)}`
      )
  )
  const activePath = resolve(
    optionalFlag(arguments_, 'active') ?? join(directory, 'active-run.json')
  )
  const conversationId = createAgentLabConversationId(executorId)
  const planned = sampled.tasks.map((task) => ({
    id: task.id,
    title: task.title,
    surface: task.surface,
    modelRequirement: task.coverage.modelRequirement,
  }))
  if (booleanFlag(arguments_, 'plan')) {
    process.stdout.write(
      `${JSON.stringify(
        {
          sampleId,
          seed: sampled.seed,
          modelSelection: selection,
          executorId,
          output: directory,
          activePath,
          tasks: planned,
        },
        null,
        2
      )}\n`
    )
    return
  }

  const startedAt = Date.now()
  const baseState = {
    schema: 'velaros/agent-lab-active-scenario@1',
    pid: process.pid,
    sampleId,
    seed: sampled.seed,
    output: directory,
    startedAt,
    total: sampled.tasks.length,
  } as const
  const updateActive = async (
    value: Omit<ActiveScenarioRun, keyof typeof baseState | 'updatedAt'>
  ): Promise<void> =>
    writeActiveScenarioRun(activePath, { ...baseState, ...value, updatedAt: Date.now() })

  await updateActive({
    taskId: null,
    sessionId: null,
    workspaceRoot: null,
    status: 'starting',
    completed: 0,
  })
  const diagnostics: ScenarioDiagnostics[] = []
  let passed = 0
  try {
    for (const [index, taskCase] of sampled.tasks.entries()) {
      const journey = replayJourney(taskCase, { modelSelection: selection })
      const taskOutput = join(
        directory,
        'runs',
        `${String(index + 1).padStart(2, '0')}-${taskCase.id}`
      )
      const job = jobFor(journey, executorId, 'real-scenario-sample', taskOutput)
      const target = sessionTargetForTask(conversationId, taskCase)
      const trial = job.trials[0]!
      const workspaceRoot = resolveFixtureRoot(
        { trial, journey, workspaceRoot: null },
        target.workspaceKey
      )
      await writeJson(join(taskOutput, 'scenario-run.json'), {
        schema: 'velaros/agent-lab-scenario-run@1',
        sampleId,
        seed: sampled.seed,
        taskId: taskCase.id,
        sessionId: target.memberSessionId,
        workspaceRoot,
        output: taskOutput,
        modelSelection: selection,
      })
      await updateActive({
        taskId: taskCase.id,
        sessionId: target.memberSessionId,
        workspaceRoot,
        status: 'running',
        completed: index,
      })
      process.stdout.write(
        `${JSON.stringify({
          kind: 'agent-lab-scenario-start',
          sampleId,
          seed: sampled.seed,
          index: index + 1,
          total: sampled.tasks.length,
          taskId: taskCase.id,
          sessionId: target.memberSessionId,
          workspaceRoot,
          output: taskOutput,
        })}\n`
      )
      const archives = await execute(job, journey, target)
      const archive = archives[0]
      if (!archive) throw new Error(`Scenario ${taskCase.id} produced no run archive`)
      const diagnostic = createScenarioDiagnostics(
        archive,
        await scenarioEventTrace(workspaceRoot),
        await readDesktopExecutionIssueSummary(target.memberSessionId)
      )
      diagnostics.push(diagnostic)
      await writeJson(join(taskOutput, 'scenario-diagnostics.json'), diagnostic)
      await writeScenarioReports(directory, sampled.seed, diagnostics)
      if (diagnostic.outcome === 'pass') passed += 1
      process.stdout.write(
        `${JSON.stringify({
          kind: 'agent-lab-scenario-finish',
          sampleId,
          taskId: taskCase.id,
          outcome: diagnostic.outcome,
          durationMs: diagnostic.durationMs,
          qualityScore: diagnostic.qualityScore,
          toolCalls: diagnostic.toolCalls,
          toolErrors: diagnostic.toolErrors,
          contextCompactions: diagnostic.contextCompactions,
          jitterEvents: diagnostic.jitterEvents,
          userEvents: `${diagnostic.userEventsDelivered}/${diagnostic.userEventsExpected}`,
        })}\n`
      )
      if (archive.manifest.exitReason === 'agent-unavailable') {
        throw new Error(`Selected model is unavailable: ${diagnostic.outcomeDetail}`)
      }
    }
    const success = passed === sampled.tasks.length
    await updateActive({
      taskId: null,
      sessionId: null,
      workspaceRoot: null,
      status: success ? 'finished' : 'failed',
      completed: sampled.tasks.length,
    })
    process.stdout.write(
      `${JSON.stringify(
        {
          schema: 'velaros/agent-lab-scenario-sample-result@1',
          sampleId,
          seed: sampled.seed,
          modelSelection: selection,
          required: sampled.tasks.length,
          passed,
          outcome: success ? 'pass' : 'fail',
          output: directory,
          activePath,
          tasks: planned,
        },
        null,
        2
      )}\n`
    )
    if (!success) process.exitCode = 1
  } catch (error) {
    await updateActive({
      taskId: null,
      sessionId: null,
      workspaceRoot: null,
      status: 'failed',
      completed: diagnostics.length,
    }).catch(() => undefined)
    throw error
  }
}

async function observe(arguments_: Arguments): Promise<void> {
  const sessionId = optionalFlag(arguments_, 'session')
  const activePath = optionalFlag(arguments_, 'active')
  if (!sessionId && !activePath) throw new Error('observe requires --session or --active')
  const output = resolve(
    optionalFlag(arguments_, 'output') ??
      join(DesktopRoot, 'artifacts/agent-lab/observations', String(Date.now()))
  )
  await observeAgentLab({
    sessionId,
    activePath: activePath ? resolve(activePath) : undefined,
    output,
    follow: booleanFlag(arguments_, 'follow'),
    intervalMs: integerFlag(arguments_, 'interval-ms', 5_000),
    warnAfterMs: integerFlag(arguments_, 'warn-after-ms', 120_000),
  })
  process.stdout.write(`${JSON.stringify({ output }, null, 2)}\n`)
}

async function abortObserved(arguments_: Arguments): Promise<void> {
  const activePath = optionalFlag(arguments_, 'active')
  const active = activePath ? await readActiveScenarioRun(activePath) : null
  const sessionId = resolveObservedAbortSession({
    sessionId: optionalFlag(arguments_, 'session'),
    activeSessionId: active?.sessionId,
    activePathProvided: Boolean(activePath),
  })
  const reason = requiredFlag(arguments_, 'reason')
  await abortObservedAgentLabSession({ sessionId, reason })
  process.stdout.write(`${JSON.stringify({ sessionId, aborted: true, reason }, null, 2)}\n`)
}

async function completedScenarioArchives(directory: string): Promise<
  Array<{
    readonly taskOutput: string
    readonly archive: RunArchive
  }>
> {
  const runsRoot = join(directory, 'runs')
  const taskDirectories = await readdir(runsRoot, { withFileTypes: true })
  const archives: Array<{ taskOutput: string; archive: RunArchive }> = []
  for (const taskDirectory of taskDirectories.filter((entry) => entry.isDirectory())) {
    const taskOutput = join(runsRoot, taskDirectory.name)
    const entries = await readdir(taskOutput, { withFileTypes: true })
    for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
      const value = await readFile(join(taskOutput, entry.name, 'report.json'), 'utf8')
        .then(JSON.parse)
        .catch(() => null)
      if (value?.manifest?.schema === 'agent-lab/run@3') {
        archives.push({ taskOutput, archive: value as RunArchive })
        break
      }
    }
  }
  return archives.sort(
    (left, right) => left.archive.manifest.startedAt - right.archive.manifest.startedAt
  )
}

async function observedScenarioSummary(
  roots: readonly string[],
  sessionId: string
): Promise<{
  peakContextPercent: number | null
  contextEpochs: number
  contextCompactions: number
  contextTokensSaved: number
}> {
  const summaries = await Promise.all(
    roots.map((root) =>
      readFile(join(root, sessionId, 'analysis.json'), 'utf8')
        .then(JSON.parse)
        .catch(() => null)
    )
  )
  const peaks = summaries.flatMap((value) =>
    typeof value?.peakContextPercent === 'number'
      ? [value.peakContextPercent]
      : typeof value?.contextPercent === 'number'
        ? [value.contextPercent]
        : []
  )
  return {
    peakContextPercent: peaks.length > 0 ? Math.max(...peaks) : null,
    contextEpochs: summaries.reduce(
      (maximum, value) =>
        Math.max(maximum, typeof value?.contextEpochs === 'number' ? value.contextEpochs : 0),
      0
    ),
    contextCompactions: summaries.reduce(
      (maximum, value) =>
        Math.max(
          maximum,
          typeof value?.contextCompactions === 'number' ? value.contextCompactions : 0
        ),
      0
    ),
    contextTokensSaved: summaries.reduce(
      (maximum, value) =>
        Math.max(
          maximum,
          typeof value?.contextTokensSaved === 'number' ? value.contextTokensSaved : 0
        ),
      0
    ),
  }
}

function supervisorReportHtml(value: unknown): string {
  const source = JSON.stringify(value, null, 2)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Agent Lab 外部监督分析</title><style>body{font:14px system-ui;margin:32px;color:#18202a;line-height:1.5}pre{white-space:pre-wrap;background:#f4f6f8;border:1px solid #d7dde5;padding:18px;border-radius:8px}</style></head><body><h1>Agent Lab 外部监督分析</h1><p>保留原始判决，同时用完整执行旁账、外部上下文观测和修订后的公平契约做事后校准。</p><pre>${source}</pre></body></html>`
}

async function analyzeSample(arguments_: Arguments): Promise<void> {
  const directory = resolve(requiredFlag(arguments_, 'input'))
  const observationRoots = (optionalFlag(arguments_, 'observations') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => resolve(value))
  const rootDiagnostics = await readFile(join(directory, 'scenario-diagnostics.json'), 'utf8')
    .then(JSON.parse)
    .catch(() => null)
  const seed =
    typeof rootDiagnostics?.seed === 'number'
      ? rootDiagnostics.seed
      : integerFlag(arguments_, 'seed', 0)
  const scenarios = []
  for (const { taskOutput, archive } of await completedScenarioArchives(directory)) {
    const taskCase = getDesktopRealTask(archive.journey.id)
    const executorId = archive.manifest.executor.executorId
    if (!DesktopExecutorIds.includes(executorId as DesktopExecutorId)) {
      throw new Error(`Unsupported executor in archive: ${executorId}`)
    }
    const target = sessionTargetForTask(
      createAgentLabConversationId(executorId as DesktopExecutorId),
      taskCase
    )
    const workspaceRoot = resolveFixtureRoot(
      { trial: archive.manifest.trial, journey: archive.journey, workspaceRoot: null },
      target.workspaceKey
    )
    const previousDiagnostic = await readFile(join(taskOutput, 'scenario-diagnostics.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    const executionIssues = await readDesktopExecutionIssueSummary(target.memberSessionId)
    const observation = await observedScenarioSummary(observationRoots, target.memberSessionId)
    const diagnostics = createScenarioDiagnostics(
      archive,
      { events: previousDiagnostic?.userEvents ?? [] },
      executionIssues,
      observation
    )
    const [execution, executionTools] = await Promise.all([
      readDesktopExecutionEvidence(target.memberSessionId),
      readDesktopExecutionToolEvidence(target.memberSessionId),
    ])
    const assertions = await evaluateAcceptance(taskCase.acceptance, {
      sessionId: target.memberSessionId,
      workspaceRoot,
      finalAnswer: null,
      terminalStatus: execution?.status ?? 'unknown',
      userFeedback: null,
      spans: executionTools.map((tool) => ({
        id: tool.id,
        category: 'tool' as const,
        status: tool.status,
        name: tool.toolName,
        startedAt: tool.startedAt,
        endedAt: tool.endedAt,
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        toolCategoryId: null,
        toolEffectKind: null,
        errorCode: tool.errorCode,
        provider: null,
        model: null,
        mutation: false,
        metrics: {
          latencyMs: Math.max(0, tool.endedAt - tool.startedAt),
          tokensIn: null,
          tokensOut: null,
          costUsd: null,
        },
      })),
      toolCalls: archive.legs.flatMap((leg) =>
        leg.observation.turns.flatMap((turn) => turn.toolCalls.map(observedToolCall))
      ),
      storageRoot: resolve(
        process.env.VELAR_AGENT_LAB_STORAGE_ROOT ?? join(DesktopRoot, '.velaros/data/storage')
      ),
    })
    const revisedContractOutcome = assertions.some((item) => item.outcome === 'fail')
      ? 'fail'
      : assertions.some((item) => item.outcome === 'unknown')
        ? 'unknown'
        : 'pass'
    scenarios.push({
      taskId: taskCase.id,
      workspaceRoot,
      diagnostics,
      revisedContractPostCheck: {
        outcome: revisedContractOutcome,
        note: '事后使用修订契约复核；不改写原始运行判决。',
        assertions,
      },
    })
  }
  const result = {
    schema: 'velaros/agent-lab-supervisor-analysis@1',
    generatedAt: Date.now(),
    seed,
    source: directory,
    observations: observationRoots,
    scenarios,
  }
  await Promise.all([
    writeJson(join(directory, 'supervisor-analysis.json'), result),
    writeFile(join(directory, 'supervisor-report.html'), supervisorReportHtml(result), 'utf8'),
  ])
  process.stdout.write(
    `${JSON.stringify(
      {
        output: join(directory, 'supervisor-analysis.json'),
        report: join(directory, 'supervisor-report.html'),
        scenarios: scenarios.map((scenario) => ({
          taskId: scenario.taskId,
          rawOutcome: scenario.diagnostics.outcome,
          revisedContractOutcome: scenario.revisedContractPostCheck.outcome,
        })),
      },
      null,
      2
    )}\n`
  )
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    await rename(temporaryPath, path)
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
  }
}

interface RuntimeDigestInput {
  readonly root: string
  readonly paths: readonly string[]
}

const DesktopRuntimeDigestPaths = Object.freeze([
  'package.json',
  'bun.lock',
  'src',
  'packages/ipc/package.json',
  'packages/ipc/src',
  'scripts/provider-scripts',
  '.velaros/provider-scripts',
  'src/devtools/agent-lab/DesktopExecutionEvidence.ts',
  'src/devtools/agent-lab/ExternalObservation.ts',
  'src/devtools/agent-lab/AttemptRecovery.ts',
  'src/devtools/agent-lab/Driver.ts',
  'src/devtools/agent-lab/Fixtures.ts',
  'src/devtools/agent-lab/ModelSelection.ts',
  'src/devtools/agent-lab/RealTaskAcceptance.ts',
  'src/devtools/agent-lab/ReplayJourney.ts',
  'src/devtools/agent-lab/Runtime.ts',
  'src/devtools/agent-lab/SessionTopology.ts',
  'src/devtools/agent-lab/Verifier.ts',
  'src/devtools/agent-lab/corpus/CorpusRuntime.ts',
  'src/devtools/agent-lab/corpus/FixtureMaterializer.ts',
  'src/devtools/agent-lab/scenarios',
  'src/devtools/agent-lab/tasks',
])

async function recoverableCampaignSessionTarget(
  directory: string,
  folderId: string,
  taskCase: RealTaskCase,
  runtimeDigest: string
): Promise<DesktopAgentLabSessionTarget> {
  const path = join(directory, 'attempts', `${safeSegment(taskCase.id)}.json`)
  const identity = {
    taskId: taskCase.id,
    taskDigest: taskDigest(taskCase),
    runtimeDigest,
  }
  const existing = await readCampaignAttempt(path)
  const sameIdentity =
    existing &&
    existing.taskId === identity.taskId &&
    existing.taskDigest === identity.taskDigest &&
    existing.runtimeDigest === identity.runtimeDigest
  const generation = sameIdentity
    ? existing.state === 'interrupted'
      ? existing.generation + 1
      : existing.generation
    : 1
  return sessionTargetForTask(folderId, taskCase, { path, identity, generation })
}

async function platformRuntimeDigestPaths(root: string): Promise<readonly string[]> {
  const packageNames = await readdir(join(root, 'packages'), { withFileTypes: true })
  return [
    'package.json',
    'bun.lock',
    ...packageNames.flatMap((entry) =>
      entry.isDirectory()
        ? [join('packages', entry.name, 'package.json'), join('packages', entry.name, 'src')]
        : []
    ),
  ]
}

async function appendRuntimePath(
  hash: ReturnType<typeof createHash>,
  root: string,
  relativePath: string
): Promise<void> {
  const absolutePath = join(root, relativePath)
  const stat = await lstat(absolutePath).catch(() => null)
  if (!stat) {
    hash.update(`missing\u0000${relativePath}\u0000`)
    return
  }
  if (stat.isDirectory()) {
    const entries = (await readdir(absolutePath)).sort()
    hash.update(`directory\u0000${relativePath}\u0000`)
    for (const entry of entries) {
      if (entry === 'dist' || entry === 'node_modules') continue
      await appendRuntimePath(hash, root, join(relativePath, entry))
    }
    return
  }
  if (stat.isSymbolicLink()) {
    hash.update(`symlink\u0000${relativePath}\u0000${await readlink(absolutePath)}\u0000`)
    return
  }
  if (!stat.isFile()) return
  hash.update(`file\u0000${relativePath}\u0000`)
  hash.update(await readFile(absolutePath))
  hash.update('\u0000')
}

async function runtimeInputDigest(input: RuntimeDigestInput): Promise<string> {
  const hash = createHash('sha256')
  for (const path of [...input.paths].sort()) await appendRuntimePath(hash, input.root, path)
  return hash.digest('hex')
}

async function currentRuntimeDigest(extra = ''): Promise<string> {
  const platformRoot = resolvePlatformWorkspaceRoot()
  const platformPaths = await platformRuntimeDigestPaths(platformRoot)
  const [desktop, platform] = await Promise.all([
    runtimeInputDigest({ root: DesktopRoot, paths: DesktopRuntimeDigestPaths }),
    runtimeInputDigest({
      root: platformRoot,
      paths: platformPaths,
    }),
  ])
  return createHash('sha256').update(JSON.stringify({ desktop, platform, extra })).digest('hex')
}

function defaultNotebookPath(
  surface: RealTaskCase['surface'],
  executorId: DesktopExecutorId,
  selection: DesktopAgentLabModelSelection | null = null
): string {
  return join(
    DesktopRoot,
    'artifacts/agent-lab/mistakes',
    `${surface}-${executorId}${selection ? modelSelectionSuffix(selection) : ''}.json`
  )
}

async function readStandaloneMistakeNotebook(path: string): Promise<MistakeNotebook> {
  const value = (await jsonFile(path)) as {
    surface?: RealTaskCase['surface']
    executorId?: DesktopExecutorId
  }
  if (
    (value.surface !== 'system' && value.surface !== 'project' && value.surface !== 'browser') ||
    !value.executorId ||
    !DesktopExecutorIds.includes(value.executorId)
  ) {
    throw new Error(`Invalid mistake notebook: ${path}`)
  }
  return normalizeMistakeNotebook(value, {
    surface: value.surface,
    executorId: value.executorId,
    now: Date.now(),
  })
}

async function readCampaignState(input: {
  ledgerPath: string
  notebookPath: string
  surface: RealTaskCase['surface']
  executorId: DesktopExecutorId
  runtimeDigest: string
  cases?: readonly RealTaskCase[]
}): Promise<{ ledger: CampaignLedger; notebook: MistakeNotebook }> {
  const now = Date.now()
  const savedLedger = (await jsonFile(input.ledgerPath).catch(() => null)) as CampaignLedger | null
  const savedNotebook = await jsonFile(input.notebookPath).catch(() => null)
  const state = {
    ledger:
      savedLedger ??
      createCampaignLedger({
        surface: input.surface,
        executorId: input.executorId,
        runtimeDigest: input.runtimeDigest,
        now,
      }),
    notebook: normalizeMistakeNotebook(savedNotebook, {
      surface: input.surface,
      executorId: input.executorId,
      now,
    }),
  }
  assertCampaignIdentity({ ...state, ...input })
  if (!input.cases) return state
  const notebook = reconcileMistakeNotebook({
    notebook: state.notebook,
    ledger: state.ledger,
    cases: input.cases,
    now,
  })
  if (notebook !== state.notebook) await writeJson(input.notebookPath, notebook)
  return { ledger: state.ledger, notebook }
}

function coverageSummary(
  cases: readonly RealTaskCase[],
  entries: Readonly<Record<string, CampaignEntry>>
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
  const coverageBank = DesktopRealTaskCatalog.filter(
    (taskCase) => !taskCase.labels.includes('marathon')
  )
  const cases = surface
    ? coverageBank.filter((taskCase) => taskCase.surface === surface)
    : coverageBank
  const campaignPath = optionalFlag(arguments_, 'campaign')
  const entries = campaignPath
    ? (((await jsonFile(resolve(campaignPath))) as { entries?: Record<string, CampaignEntry> })
        .entries ?? {})
    : {}
  const dimensions = {
    archetypes: [...new Set(cases.map((taskCase) => taskCase.coverage.archetype))].sort(),
    dataShapes: [...new Set(cases.flatMap((taskCase) => taskCase.coverage.dataShapes))].sort(),
    risks: [...new Set(cases.map((taskCase) => taskCase.coverage.risk))].sort(),
    lifecycles: [...new Set(cases.map((taskCase) => taskCase.coverage.lifecycle))].sort(),
    paths: [...new Set(cases.map((taskCase) => taskCase.coverage.path))].sort(),
    interactions: [...new Set(cases.map((taskCase) => taskCase.coverage.interaction))].sort(),
    modelRequirements: [
      ...new Set(cases.map((taskCase) => taskCase.coverage.modelRequirement)),
    ].sort(),
  }
  process.stdout.write(
    `${JSON.stringify({ cases: cases.length, dimensions, summary: coverageSummary(cases, entries) }, null, 2)}\n`
  )
}

async function campaign(arguments_: Arguments): Promise<void> {
  const surface = requiredFlag(arguments_, 'surface')
  if (surface !== 'system' && surface !== 'project' && surface !== 'browser') {
    throw new Error('--surface must be system, project, or browser')
  }
  const executorId = executor(arguments_)
  const selection = modelSelection(arguments_)
  const runtimeDigest = await currentRuntimeDigest(
    `${optionalFlag(arguments_, 'environment-digest') ?? ''}\u0000${modelSelectionDigest(selection)}`
  )
  const directory = resolve(
    optionalFlag(arguments_, 'resume') ??
      optionalFlag(arguments_, 'output') ??
      join(
        DesktopRoot,
        'artifacts/agent-lab/campaigns',
        `${surface}-${executorId}${modelSelectionSuffix(selection)}`
      )
  )
  const ledgerPath = join(directory, 'campaign.json')
  const notebookPath = resolve(
    optionalFlag(arguments_, 'notebook') ?? defaultNotebookPath(surface, executorId, selection)
  )
  const run = async (): Promise<void> => {
    const cases = DesktopRealTaskCatalog.filter(
      (taskCase) => taskCase.surface === surface && !taskCase.labels.includes('marathon')
    )
    let { ledger, notebook } = await readCampaignState({
      ledgerPath,
      notebookPath,
      surface,
      executorId,
      runtimeDigest,
      cases,
    })
    const requestedIds = new Set(
      (optionalFlag(arguments_, 'ids') ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
    )
    const planningCases =
      requestedIds.size === 0 ? cases : cases.filter((taskCase) => requestedIds.has(taskCase.id))
    const unknownIds = [...requestedIds].filter(
      (id) => !planningCases.some((taskCase) => taskCase.id === id)
    )
    if (unknownIds.length > 0) {
      throw new Error(`Unknown ${surface} campaign task ids: ${unknownIds.join(', ')}`)
    }
    const limit = integerFlag(arguments_, 'limit', 12)
    const failureBudget = integerFlag(arguments_, 'failure-budget', 1)
    const plan = planCampaign({ cases: planningCases, ledger, notebook, limit })
    const conversationId = createAgentLabConversationId(executorId)
    if (booleanFlag(arguments_, 'plan')) {
      process.stdout.write(
        `${JSON.stringify(
          {
            surface,
            executorId,
            modelSelection: selection,
            runtimeDigest,
            directory,
            notebookPath,
            conversationId,
            selected: plan.selected.map((taskCase) => ({
              id: taskCase.id,
              score: plan.scores[taskCase.id],
            })),
            reusedTaskIds: plan.reusedTaskIds,
            duplicateTaskIds: plan.duplicateTaskIds,
            blockedFailureKeys: plan.blockedFailureKeys,
          },
          null,
          2
        )}\n`
      )
      return
    }
    if (plan.blockedFailureKeys.length > 0) {
      process.stdout.write(
        `${JSON.stringify({ status: 'blocked-by-mistakes', notebookPath, failureKeys: plan.blockedFailureKeys }, null, 2)}\n`
      )
      process.exitCode = 2
      return
    }
    let failuresSeen = 0
    let executed = 0
    for (const [index, taskCase] of plan.selected.entries()) {
      const taskOutput = join(
        directory,
        'runs',
        `${String(index + 1).padStart(3, '0')}-${taskCase.id}`
      )
      let outcome: RunArchiveOutcome['outcome'] = 'void'
      let detail = 'run did not produce an archive'
      let provider: string | null = null
      let model: string | null = null
      try {
        const journey = replayJourney(taskCase, { modelSelection: selection })
        const archives = await execute(
          jobFor(journey, executorId, `${surface}-adaptive-campaign`, taskOutput),
          journey,
          await recoverableCampaignSessionTarget(directory, conversationId, taskCase, runtimeDigest)
        )
        const result = archives[0]
        if (result) {
          ;({ outcome, detail } = classifyRunArchiveOutcome(result))
          provider = result.manifest.executor.provider
          model = result.manifest.executor.model
        }
      } catch (error) {
        detail = error instanceof Error ? error.message : String(error)
      }
      const recorded = recordCampaignResult({
        ledger,
        notebook,
        task: taskCase,
        outcome,
        detail,
        output: taskOutput,
        provider,
        model,
        now: Date.now(),
      })
      ledger = recorded.ledger
      notebook = recorded.notebook
      executed += 1
      await Promise.all([writeJson(ledgerPath, ledger), writeJson(notebookPath, notebook)])
      const summary = coverageSummary(cases, ledger.entries)[0]
      process.stdout.write(
        `[${index + 1}/${plan.selected.length}] ${taskCase.id}: ${outcome}; model=${provider ?? 'unknown'}/${model ?? 'unknown'}; verifiedCoverage=${((summary?.verifiedCoverage ?? 0) * 100).toFixed(1)}%${recorded.failureKey ? `; failure=${recorded.failureKey}` : ''}\n`
      )
      if (outcome !== 'pass') {
        failuresSeen += 1
        if (failuresSeen >= failureBudget) break
      }
    }
    const summary = coverageSummary(cases, ledger.entries)
    await writeFile(
      join(directory, 'coverage.json'),
      `${JSON.stringify(summary, null, 2)}\n`,
      'utf8'
    )
    process.stdout.write(
      `${JSON.stringify(
        {
          directory,
          notebookPath,
          planned: plan.selected.length,
          executed,
          reused: plan.reusedTaskIds.length,
          failuresSeen,
          openMistakes: notebook.failures
            .filter((failure) => failure.state !== 'closed')
            .map((failure) => failure.key),
          summary,
        },
        null,
        2
      )}\n`
    )
    if (failuresSeen > 0) process.exitCode = 1
  }

  if (booleanFlag(arguments_, 'plan')) return run()
  const lease = await acquireCampaignStateLease(directory, notebookPath)
  try {
    await run()
  } finally {
    await lease.release()
  }
}

async function mistake(arguments_: Arguments): Promise<void> {
  const notebookPath = resolve(requiredFlag(arguments_, 'notebook'))
  const lease = await acquireMistakeNotebookLease(notebookPath)
  try {
    const key = requiredFlag(arguments_, 'key')
    const state = requiredFlag(arguments_, 'state') as FailureResolutionState
    if (!['diagnosed', 'fixed'].includes(state)) {
      throw new Error(
        '--state must be diagnosed or fixed; proving and closed require passing proof tasks'
      )
    }
    const notebook = await readStandaloneMistakeNotebook(notebookPath)
    const failure = notebook.failures.find((entry) => entry.key === key)
    if (!failure) throw new Error(`Unknown mistake key: ${key}`)
    const classification = optionalFlag(arguments_, 'class') as RootCauseClass | undefined
    if (
      classification &&
      ![
        'environment',
        'evaluation-design',
        'prompt',
        'tool-design',
        'tool-contract',
        'parameter-validation',
        'runtime',
        'workspace-adapter',
        'model',
        'unknown',
      ].includes(classification)
    ) {
      throw new Error('Unknown --class')
    }
    const updated = transitionCampaignFailure({
      failure,
      state,
      classification,
      rootCause: optionalFlag(arguments_, 'root-cause'),
      fixReference: optionalFlag(arguments_, 'fix-reference'),
      proofTaskIds: (optionalFlag(arguments_, 'proof') ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    })
    const next: MistakeNotebook = {
      ...notebook,
      updatedAt: Date.now(),
      failures: notebook.failures.map((entry) => (entry.key === key ? updated : entry)),
    }
    await writeJson(notebookPath, next)
    process.stdout.write(`${JSON.stringify(updated, null, 2)}\n`)
  } finally {
    await lease.release()
  }
}

async function rebaseCampaign(arguments_: Arguments): Promise<void> {
  const campaignPath = resolve(requiredFlag(arguments_, 'campaign'))
  const campaignIdentity = (await jsonFile(campaignPath)) as CampaignLedger
  if (campaignIdentity.schema !== 'velaros/agent-lab-campaign@2') {
    throw new Error(`Only campaign@2 ledgers can be rebased: ${campaignPath}`)
  }
  const notebookPath = resolve(
    optionalFlag(arguments_, 'notebook') ??
      defaultNotebookPath(campaignIdentity.surface, campaignIdentity.executorId)
  )
  const lease = await acquireCampaignStateLease(dirname(campaignPath), notebookPath)
  try {
    const reason = requiredFlag(arguments_, 'reason')
    const ledger = (await jsonFile(campaignPath)) as CampaignLedger
    if (ledger.schema !== 'velaros/agent-lab-campaign@2') {
      throw new Error(`Only campaign@2 ledgers can be rebased: ${campaignPath}`)
    }
    const runtimeDigest = await currentRuntimeDigest(
      optionalFlag(arguments_, 'environment-digest') ?? ''
    )
    const cases = DesktopRealTaskCatalog.filter(
      (taskCase) => taskCase.surface === ledger.surface && !taskCase.labels.includes('marathon')
    )
    const notebook = normalizeMistakeNotebook(await jsonFile(notebookPath).catch(() => null), {
      surface: ledger.surface,
      executorId: ledger.executorId,
      now: Date.now(),
    })
    const dropTaskIds = new Set(
      (optionalFlag(arguments_, 'drop') ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
    )
    const next = rebaseCampaignLedger({
      ledger,
      cases,
      runtimeDigest,
      reason,
      dropTaskIds,
      now: Date.now(),
    })
    assertCampaignIdentity({
      ledger: next,
      notebook,
      surface: ledger.surface,
      executorId: ledger.executorId,
      runtimeDigest,
    })
    const nextNotebook = reconcileMistakeNotebook({
      notebook,
      ledger: next,
      cases,
      now: Date.now(),
    })
    await Promise.all([writeJson(campaignPath, next), writeJson(notebookPath, nextNotebook)])
    process.stdout.write(
      `${JSON.stringify(
        {
          campaignPath,
          notebookPath,
          fromRuntimeDigest: ledger.runtimeDigest,
          toRuntimeDigest: runtimeDigest,
          retainedTaskIds: Object.keys(next.entries).sort(),
          droppedTaskIds: next.rebases?.at(-1)?.droppedTaskIds ?? [],
          reason,
        },
        null,
        2
      )}\n`
    )
  } finally {
    await lease.release()
  }
}

async function certify(arguments_: Arguments): Promise<void> {
  const level = requiredFlag(arguments_, 'level')
  if (level !== 'acceptance' && level !== 'marathon') {
    throw new Error('--level must be acceptance or marathon')
  }
  const executorId = executor(arguments_)
  const selection = modelSelection(arguments_)
  const runtimeDigest = await currentRuntimeDigest(
    `${optionalFlag(arguments_, 'environment-digest') ?? ''}\u0000${modelSelectionDigest(selection)}`
  )
  const directory = resolve(
    optionalFlag(arguments_, 'output') ??
      join(
        DesktopRoot,
        'artifacts/agent-lab/certifications',
        `${level}${modelSelectionSuffix(selection)}-${Date.now()}`
      )
  )
  const notebookPath = resolve(
    optionalFlag(arguments_, 'notebook') ?? defaultNotebookPath('system', executorId, selection)
  )
  const lease = await acquireCampaignStateLease(directory, notebookPath)
  try {
    const { ledger: initialLedger, notebook: initialNotebook } = await readCampaignState({
      ledgerPath: join(directory, 'campaign.json'),
      notebookPath,
      surface: 'system',
      executorId,
      runtimeDigest,
    })
    const unresolved = initialNotebook.failures.filter((failure) => failure.state !== 'closed')
    const tasks = getSystemCertificationTasks(level)
    if (booleanFlag(arguments_, 'plan')) {
      process.stdout.write(
        `${JSON.stringify(
          {
            level,
            executorId,
            modelSelection: selection,
            directory,
            notebookPath,
            blockedFailureKeys: unresolved.map((failure) => failure.key),
            tasks: tasks.map((task) => ({
              id: task.id,
              modelRequirement: task.coverage.modelRequirement,
            })),
          },
          null,
          2
        )}\n`
      )
      return
    }
    if (unresolved.length > 0) {
      throw new Error(
        `Certification requires a cleared mistake notebook: ${unresolved.map((failure) => failure.key).join(', ')}`
      )
    }
    let ledger = initialLedger
    let notebook = initialNotebook
    let passed = 0
    const conversationId = createAgentLabConversationId(executorId)
    for (const [index, taskCase] of tasks.entries()) {
      const taskOutput = join(
        directory,
        'runs',
        `${String(index + 1).padStart(2, '0')}-${taskCase.id}`
      )
      let outcome: RunArchiveOutcome['outcome'] = 'void'
      let detail = 'run did not produce an archive'
      let provider: string | null = null
      let model: string | null = null
      try {
        const journey = replayJourney(taskCase, { modelSelection: selection })
        const archives = await execute(
          jobFor(journey, executorId, `system-${level}-certification`, taskOutput),
          journey,
          await recoverableCampaignSessionTarget(directory, conversationId, taskCase, runtimeDigest)
        )
        const result = archives[0]
        if (result) {
          ;({ outcome, detail } = classifyRunArchiveOutcome(result))
          provider = result.manifest.executor.provider
          model = result.manifest.executor.model
        }
      } catch (error) {
        detail = error instanceof Error ? error.message : String(error)
      }
      const recorded = recordCampaignResult({
        ledger,
        notebook,
        task: taskCase,
        outcome,
        detail,
        output: taskOutput,
        provider,
        model,
        now: Date.now(),
      })
      ledger = recorded.ledger
      notebook = recorded.notebook
      await Promise.all([
        writeJson(join(directory, 'campaign.json'), ledger),
        writeJson(notebookPath, notebook),
      ])
      process.stdout.write(
        `[${index + 1}/${tasks.length}] ${taskCase.id}: ${outcome}; model=${provider ?? 'unknown'}/${model ?? 'unknown'}\n`
      )
      if (outcome !== 'pass') break
      passed += 1
    }
    const result = {
      schema: 'velaros/agent-lab-certification@1',
      level,
      modelSelection: selection,
      required: tasks.length,
      passed,
      outcome: passed === tasks.length ? 'pass' : 'fail',
      runtimeDigest,
      directory,
      notebookPath,
    }
    await writeJson(join(directory, 'certification.json'), result)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    if (result.outcome !== 'pass') process.exitCode = 1
  } finally {
    await lease.release()
  }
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
    `VelarOS Desktop Agent Lab\n\n模型评测题库：独立、目标驱动的真实长任务。窄粒度覆盖题只参加零模型代码检查。\n真实场景：\n${tasks}\n基础设施探针：desktop-driver-probe（仅显式运行）。\n执行体：${DesktopExecutorIds.join(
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
  run      --task ID --provider ID --model ID [--executor velar-internal] [--plan] [--output DIR]
  sample   --provider ID --model ID [--count 3] [--seed N] [--ids task-a,task-b] [--executor velar-internal] [--plan] [--output DIR] [--active FILE]
  replay   --case FILE --provider ID --model ID [--executor velar-internal] [--plan] [--output DIR]
  campaign --surface system|project|browser --provider ID --model ID [--executor velar-internal] [--resume DIR] [--ids task-a,task-b] [--limit N] [--failure-budget N] [--notebook FILE] [--plan]
  rebase-campaign --campaign FILE --reason TEXT [--drop task-a,task-b] [--notebook FILE]
  mistake  --notebook FILE --key KEY --state diagnosed|fixed [--class CLASS] [--root-cause TEXT] [--fix-reference REF] [--proof task-a,task-b]
  certify  --level acceptance|marathon --provider ID --model ID [--executor velar-internal] [--notebook FILE] [--plan] [--output DIR]
  coverage [--surface system|project|browser] [--campaign DIR/campaign.json]
  probe    --provider ID --model ID [--executor velar-internal] [--plan] [--output DIR]  仅诊断驱动链，不是产品回归门
  observe  (--session ID | --active FILE) [--follow] [--interval-ms 5000] [--warn-after-ms 120000] [--output DIR]
  abort    --session ID [--active FILE] --reason TEXT
  analyze-sample --input DIR [--observations DIR,DIR]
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
  if (arguments_.command === 'sample') return sample(arguments_)
  if (arguments_.command === 'replay') return replay(arguments_)
  if (arguments_.command === 'campaign') return campaign(arguments_)
  if (arguments_.command === 'rebase-campaign') return rebaseCampaign(arguments_)
  if (arguments_.command === 'mistake') return mistake(arguments_)
  if (arguments_.command === 'certify') return certify(arguments_)
  if (arguments_.command === 'coverage') return coverage(arguments_)
  if (arguments_.command === 'probe') return probe(arguments_)
  if (arguments_.command === 'observe') return observe(arguments_)
  if (arguments_.command === 'abort') return abortObserved(arguments_)
  if (arguments_.command === 'analyze-sample') return analyzeSample(arguments_)
  if (arguments_.command === 'clean') return clean(arguments_)
  throw new Error(`Unknown command: ${arguments_.command}`)
}

main().catch((error) => {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
  process.stderr.write(`${detail}\n`)
  process.exitCode = 1
})
