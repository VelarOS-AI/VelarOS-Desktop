import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

import { z } from 'zod'

import { isPathInsideRoot } from '@velaros/core/utils/PathContainmentHelper'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'
import type {
  SystemBackgroundTaskRecord,
  SystemCommandRunRecord,
  SystemOpenPortInfo,
} from '@shared/types'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { ToolContext, VelaTool } from '../../ToolTypes'

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_INTERVAL_MS = 1_000
const MAX_TIMEOUT_MS = 120_000
const MAX_INTERVAL_MS = 30_000
const HTTP_REQUEST_TIMEOUT_MS = 5_000
const TEXT_EXCERPT_CHARS = 500

const durationTargetSchema = z.object({
  kind: z
    .literal('duration')
    .describe('Wait for the duration without checking an external target.'),
})

const backgroundTaskTargetSchema = z.object({
  kind: z.literal('background_task'),
  taskId: z.string().min(1).max(160).describe('Background task id or command run id.'),
  expected: z
    .enum(['running', 'exited', 'output_includes'])
    .optional()
    .describe('Condition to observe. Defaults to exited unless textIncludes is provided.'),
  textIncludes: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Text that must appear in recent background output when expected is output_includes.'
    ),
})

const commandRunTargetSchema = z.object({
  kind: z.literal('command_run'),
  runId: z.string().min(1).max(160).describe('Command run id from command_runs.'),
  expected: z
    .enum(['running', 'finished', 'passed', 'failed', 'timed-out'])
    .optional()
    .describe('Command status to observe. Defaults to finished.'),
})

const portTargetSchema = z.object({
  kind: z.literal('port'),
  port: z.number().int().min(1).max(65_535),
  host: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe('Optional local address to match, such as 127.0.0.1.'),
  expected: z.enum(['open', 'closed']).describe('Whether the local port should be open or closed.'),
})

const httpTargetSchema = z.object({
  kind: z.literal('http'),
  url: z.string().url().max(2_000),
  expectedStatus: z.number().int().min(100).max(599).optional(),
  textIncludes: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe('Text that must appear in the HTTP response body.'),
})

const fileTargetSchema = z.object({
  kind: z.literal('file'),
  path: z
    .string()
    .min(1)
    .max(1_000)
    .describe('Workspace-relative path, or an absolute path inside the current workspace root.'),
  expected: z.enum(['exists', 'modified']),
  sinceMtimeMs: z
    .number()
    .finite()
    .nonnegative()
    .optional()
    .describe(
      'Modification timestamp baseline for expected=modified. Defaults to wait start time.'
    ),
})

const browserPageTargetSchema = z.object({
  kind: z.literal('browser_page'),
  expected: z.enum(['loaded', 'url_changed', 'text_visible']),
  previousUrl: z
    .string()
    .max(2_000)
    .optional()
    .describe('Baseline URL for expected=url_changed. Defaults to the first observed URL.'),
  text: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe('Visible text to wait for when expected=text_visible.'),
})

const waitTargetSchema = z.discriminatedUnion('kind', [
  durationTargetSchema,
  backgroundTaskTargetSchema,
  commandRunTargetSchema,
  portTargetSchema,
  httpTargetSchema,
  fileTargetSchema,
  browserPageTargetSchema,
])

const waitForObservationSchema = z.object({
  reason: z
    .string()
    .min(1)
    .max(500)
    .describe('Why the agent needs to wait. This is shown in diagnostics and should be specific.'),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(MAX_TIMEOUT_MS)
    .optional()
    .describe(`Maximum time to wait. Defaults to ${DEFAULT_TIMEOUT_MS}ms.`),
  intervalMs: z
    .number()
    .int()
    .min(1)
    .max(MAX_INTERVAL_MS)
    .optional()
    .describe(`Polling interval. Defaults to ${DEFAULT_INTERVAL_MS}ms.`),
  target: waitTargetSchema,
})

type WaitForObservationInput = z.infer<typeof waitForObservationSchema>
type WaitTarget = WaitForObservationInput['target']

interface Observation {
  kind: WaitTarget['kind']
  matched: boolean
  summary: string
  evidence: Nullable<Record<string, unknown>>
}

interface WaitForObservationResult {
  status: 'observed' | 'timeout' | 'aborted'
  elapsedMs: number
  attempts: number
  reason: string
  targetKind: WaitTarget['kind']
  observation: Observation
  nextSuggestedAction: Nullable<string>
}

type Observer = () => Promise<Observation>

const waitForObservation: VelaTool<WaitForObservationInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '等待一个短时可观察条件，然后把最新证据返回给模型继续决策。' +
      '用于 dev server 启动、后台任务输出、端口开放、HTTP 就绪、文件变化或浏览器页面稳定等场景；' +
      '不要用它创建定时任务或长期自动化。等待必须有明确 reason、timeout 和可观察目标。',
  }),
  schema: waitForObservationSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx): Promise<WaitForObservationResult> => {
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const intervalMs = input.intervalMs ?? DEFAULT_INTERVAL_MS
    const startedAt = Date.now()
    const deadline = startedAt + timeoutMs
    const timers = new TimerScope({ name: 'wait_for_observation' })
    let attempts = 0
    let lastObservation = buildInitialObservation(input.target)

    try {
      ctx.abortSignal.throwIfAborted()

      if (input.target.kind === 'duration') {
        attempts = 1
        await timers.sleep(timeoutMs, {
          signal: ctx.abortSignal,
          label: 'wait_for_observation.duration',
          unref: true,
        })
        lastObservation = {
          kind: 'duration',
          matched: true,
          summary: `Waited for ${timeoutMs}ms.`,
          evidence: null,
        }
        return buildResult('observed', input, startedAt, attempts, lastObservation)
      }

      const observe = createObserver(input.target, ctx, startedAt)

      while (Date.now() <= deadline) {
        ctx.abortSignal.throwIfAborted()
        attempts += 1
        lastObservation = await observe()

        if (lastObservation.matched) {
          return buildResult('observed', input, startedAt, attempts, lastObservation)
        }

        const remainingMs = deadline - Date.now()
        if (remainingMs <= 0) {
          break
        }

        await timers.sleep(Math.min(intervalMs, remainingMs), {
          signal: ctx.abortSignal,
          label: 'wait_for_observation.poll',
          unref: true,
        })
      }

      return buildResult('timeout', input, startedAt, attempts, lastObservation)
    } catch (error) {
      if (isAbortError(error)) {
        return buildResult('aborted', input, startedAt, attempts, {
          ...lastObservation,
          summary: 'Wait was aborted before the observation condition matched.',
        })
      }

      throw error
    } finally {
      timers.dispose()
    }
  },
}

function buildResult(
  status: WaitForObservationResult['status'],
  input: WaitForObservationInput,
  startedAt: number,
  attempts: number,
  observation: Observation
): WaitForObservationResult {
  return {
    status,
    elapsedMs: Date.now() - startedAt,
    attempts,
    reason: input.reason,
    targetKind: input.target.kind,
    observation,
    nextSuggestedAction: buildNextSuggestedAction(status, observation),
  }
}

function buildNextSuggestedAction(
  status: WaitForObservationResult['status'],
  observation: Observation
): Nullable<string> {
  if (status === 'observed') {
    return 'Use the returned observation evidence to decide the next action.'
  }

  if (status === 'timeout') {
    return `Inspect the latest ${observation.kind} evidence, then either retry with a longer timeout or choose a different diagnostic step.`
  }

  return null
}

function buildInitialObservation(target: WaitTarget): Observation {
  return {
    kind: target.kind,
    matched: false,
    summary: 'Observation has not run yet.',
    evidence: null,
  }
}

function createObserver(target: WaitTarget, ctx: ToolContext, startedAt: number): Observer {
  switch (target.kind) {
    case 'duration':
      return async () => ({
        kind: 'duration',
        matched: true,
        summary: 'Requested duration elapsed.',
        evidence: null,
      })
    case 'background_task':
      return () => observeBackgroundTask(target, ctx)
    case 'command_run':
      return () => observeCommandRun(target, ctx)
    case 'port':
      return () => observePort(target, ctx)
    case 'http':
      return () => observeHttp(target, ctx)
    case 'file':
      return () => observeFile(target, ctx, startedAt)
    case 'browser_page':
      return createBrowserPageObserver(target, ctx)
  }
}

async function observeBackgroundTask(
  target: Extract<WaitTarget, { kind: 'background_task' }>,
  ctx: ToolContext
): Promise<Observation> {
  const tasks = await ctx.system.listBackgroundTasks({ limit: 100, onlyRunning: false })
  const task = tasks.find(
    (candidate) => candidate.id === target.taskId || candidate.runId === target.taskId
  )
  const expected = target.expected ?? (target.textIncludes ? 'output_includes' : 'exited')

  if (!task) {
    return {
      kind: 'background_task',
      matched: false,
      summary: `Background task ${target.taskId} was not found.`,
      evidence: null,
    }
  }

  const matched =
    expected === 'output_includes'
      ? !!target.textIncludes && (task.recentOutput ?? '').includes(target.textIncludes)
      : task.status === expected

  return {
    kind: 'background_task',
    matched,
    summary: matched
      ? `Background task ${target.taskId} matched ${expected}.`
      : buildBackgroundTaskMissSummary(target, task, expected),
    evidence: backgroundTaskEvidence(task),
  }
}

function buildBackgroundTaskMissSummary(
  target: Extract<WaitTarget, { kind: 'background_task' }>,
  task: SystemBackgroundTaskRecord,
  expected: 'running' | 'exited' | 'output_includes'
): string {
  if (expected === 'output_includes') {
    return `Background task ${target.taskId} output does not include "${target.textIncludes ?? ''}" yet.`
  }

  return `Background task ${target.taskId} is ${task.status}; waiting for ${expected}.`
}

function backgroundTaskEvidence(task: SystemBackgroundTaskRecord): Record<string, unknown> {
  return {
    id: task.id,
    runId: task.runId,
    command: task.command,
    cwd: task.cwd,
    pid: task.pid,
    status: task.status,
    logPath: task.logPath,
    ports: task.ports,
    recentOutput: task.recentOutput,
    startedAt: task.startedAt,
    updatedAt: task.updatedAt,
  }
}

async function observeCommandRun(
  target: Extract<WaitTarget, { kind: 'command_run' }>,
  ctx: ToolContext
): Promise<Observation> {
  const runs = ctx.system.listCommandRuns({ limit: 100 })
  const run = runs.find((candidate) => candidate.id === target.runId)
  const expected = target.expected ?? 'finished'

  if (!run) {
    return {
      kind: 'command_run',
      matched: false,
      summary: `Command run ${target.runId} was not found.`,
      evidence: null,
    }
  }

  const matched =
    expected === 'finished'
      ? run.status === 'passed' || run.status === 'failed' || run.status === 'timed-out'
      : run.status === expected

  return {
    kind: 'command_run',
    matched,
    summary: matched
      ? `Command run ${target.runId} matched ${expected}.`
      : `Command run ${target.runId} is ${run.status}; waiting for ${expected}.`,
    evidence: commandRunEvidence(run),
  }
}

function commandRunEvidence(run: SystemCommandRunRecord): Record<string, unknown> {
  return {
    id: run.id,
    scope: run.scope,
    command: run.command,
    cwd: run.cwd,
    status: run.status,
    success: run.success,
    exitCode: run.exitCode,
    signal: run.signal,
    timedOut: run.timedOut,
    background: run.background,
    pid: run.pid,
    stdoutPreview: run.stdoutPreview,
    stderrPreview: run.stderrPreview,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  }
}

async function observePort(
  target: Extract<WaitTarget, { kind: 'port' }>,
  ctx: ToolContext
): Promise<Observation> {
  const ports = await ctx.system.listOpenPorts({ port: target.port, limit: 20, includeCwd: true })
  const matchingPorts = target.host
    ? ports.filter(
        (entry) =>
          entry.address === target.host || entry.address === '*' || entry.address === '0.0.0.0'
      )
    : ports
  const open = matchingPorts.length > 0
  const matched = target.expected === 'open' ? open : !open

  return {
    kind: 'port',
    matched,
    summary: matched
      ? `Port ${target.port} is ${target.expected}.`
      : `Port ${target.port} is ${open ? 'open' : 'closed'}; waiting for ${target.expected}.`,
    evidence: {
      port: target.port,
      host: target.host ?? null,
      open,
      entries: matchingPorts.map(portEvidence),
    },
  }
}

function portEvidence(port: SystemOpenPortInfo): Record<string, unknown> {
  return {
    port: port.port,
    protocol: port.protocol,
    address: port.address,
    pid: port.pid,
    processName: port.processName,
    command: port.command,
    state: port.state,
    cwd: port.cwd,
  }
}

async function observeHttp(
  target: Extract<WaitTarget, { kind: 'http' }>,
  ctx: ToolContext
): Promise<Observation> {
  const controller = new AbortController()
  const abort = (): void => controller.abort(ctx.abortSignal.reason)
  ctx.abortSignal.addEventListener('abort', abort, { once: true })
  const timers = new TimerScope({ name: 'wait_for_observation.http' })
  const timeout = timers.after(HTTP_REQUEST_TIMEOUT_MS, () => controller.abort(), { unref: true })

  try {
    const response = await fetch(target.url, { signal: controller.signal })
    const text = target.textIncludes ? await response.text() : ''
    const statusMatched = target.expectedStatus
      ? response.status === target.expectedStatus
      : response.ok
    const textMatched = target.textIncludes ? text.includes(target.textIncludes) : true
    const matched = statusMatched && textMatched

    return {
      kind: 'http',
      matched,
      summary: matched
        ? `HTTP ${target.url} matched the expected response.`
        : buildHttpMissSummary(target, response.status, statusMatched, textMatched),
      evidence: {
        url: target.url,
        status: response.status,
        ok: response.ok,
        statusText: response.statusText,
        textExcerpt: target.textIncludes ? buildTextExcerpt(text, target.textIncludes) : null,
      },
    }
  } catch (error) {
    if (isAbortError(error) && ctx.abortSignal.aborted) {
      throw error
    }

    return {
      kind: 'http',
      matched: false,
      summary: `HTTP ${target.url} is not observable yet: ${errorMessage(error)}`,
      evidence: {
        url: target.url,
        error: errorMessage(error),
      },
    }
  } finally {
    timeout.cancel()
    timers.dispose()
    ctx.abortSignal.removeEventListener('abort', abort)
  }
}

function buildHttpMissSummary(
  target: Extract<WaitTarget, { kind: 'http' }>,
  status: number,
  statusMatched: boolean,
  textMatched: boolean
): string {
  if (!statusMatched) {
    return `HTTP ${target.url} returned ${status}; waiting for ${target.expectedStatus ?? '2xx'}.`
  }

  if (!textMatched) {
    return `HTTP ${target.url} response does not include "${target.textIncludes ?? ''}" yet.`
  }

  return `HTTP ${target.url} did not match yet.`
}

async function observeFile(
  target: Extract<WaitTarget, { kind: 'file' }>,
  ctx: ToolContext,
  startedAt: number
): Promise<Observation> {
  const rootPath = requireWorkspaceRoot(ctx)
  const filePath = resolveWorkspaceFilePath(rootPath, target.path)

  try {
    const fileStat = await stat(filePath)
    const baseline = target.sinceMtimeMs ?? startedAt
    const matched = target.expected === 'exists' || fileStat.mtimeMs > baseline

    return {
      kind: 'file',
      matched,
      summary: matched
        ? `File ${target.path} matched ${target.expected}.`
        : `File ${target.path} exists but has not been modified after ${Math.round(baseline)}.`,
      evidence: {
        path: filePath,
        exists: true,
        size: fileStat.size,
        modifiedAt: fileStat.mtimeMs,
      },
    }
  } catch (error) {
    return {
      kind: 'file',
      matched: false,
      summary: `File ${target.path} does not exist yet.`,
      evidence: {
        path: filePath,
        exists: false,
        error: errorMessage(error),
      },
    }
  }
}

function createBrowserPageObserver(
  target: Extract<WaitTarget, { kind: 'browser_page' }>,
  ctx: ToolContext
): Observer {
  if (!ctx.browser.isActive()) {
    throw new AppError('VALIDATION', 'Browser page wait requires an active browser session.')
  }

  let baselineUrl = target.previousUrl ?? null

  return async () => {
    if (target.expected === 'text_visible') {
      if (!target.text) {
        throw new AppError('VALIDATION', 'browser_page text_visible requires target.text.')
      }

      const inspection = await ctx.browser.inspectPage({ waitForNetworkIdle: true })
      const matched = inspection.text.includes(target.text)
      return {
        kind: 'browser_page',
        matched,
        summary: matched
          ? `Browser page text is visible: "${target.text}".`
          : `Browser page text is not visible yet: "${target.text}".`,
        evidence: {
          url: inspection.url,
          title: inspection.title,
          textExcerpt: buildTextExcerpt(inspection.text, target.text),
          textTruncated: inspection.textTruncated,
        },
      }
    }

    const pageState = await ctx.browser.getPageState()
    if (target.expected === 'url_changed') {
      baselineUrl = baselineUrl ?? pageState.url
      const matched = pageState.url !== baselineUrl
      return {
        kind: 'browser_page',
        matched,
        summary: matched
          ? `Browser page URL changed to ${pageState.url}.`
          : `Browser page URL is still ${pageState.url}.`,
        evidence: {
          url: pageState.url,
          baselineUrl,
          title: pageState.title,
          loadState: pageState.loadState,
          lastNavigationError: pageState.lastNavigationError ?? null,
        },
      }
    }

    const matched = pageState.loadState === 'loaded'
    return {
      kind: 'browser_page',
      matched,
      summary: matched
        ? `Browser page loaded: ${pageState.title || pageState.url}.`
        : `Browser page load state is ${pageState.loadState}.`,
      evidence: {
        url: pageState.url,
        title: pageState.title,
        loadState: pageState.loadState,
        lastNavigationError: pageState.lastNavigationError ?? null,
      },
    }
  }
}

function requireWorkspaceRoot(ctx: ToolContext): string {
  if (!ctx.hasWorkspaceRoot()) {
    throw new AppError('VALIDATION', 'File observation requires an active workspace root.')
  }

  return ctx.workspace.getRootPath()
}

function resolveWorkspaceFilePath(rootPath: string, inputPath: string): string {
  const filePath = isAbsolute(inputPath) ? resolve(inputPath) : resolve(rootPath, inputPath)
  if (!isPathInsideRoot(rootPath, filePath)) {
    throw new AppError('PERMISSION', `File observation path is outside the workspace: ${inputPath}`)
  }

  return filePath
}

function buildTextExcerpt(text: string, needle: string): string {
  const index = text.indexOf(needle)
  if (index < 0) {
    return text.slice(0, TEXT_EXCERPT_CHARS)
  }

  const start = Math.max(0, index - Math.floor(TEXT_EXCERPT_CHARS / 2))
  return text.slice(start, start + TEXT_EXCERPT_CHARS)
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export { waitForObservation }
export type { WaitForObservationInput, WaitForObservationResult }
