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
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { ToolContext, VelaTool } from '../../ToolTypes'

export const DEFAULT_TIMEOUT_MS = 10_000
export const DEFAULT_INTERVAL_MS = 1_000
export const MAX_TIMEOUT_MS = 120_000
export const MAX_INTERVAL_MS = 30_000
export const HTTP_REQUEST_TIMEOUT_MS = 5_000
export const TEXT_EXCERPT_CHARS = 500

export const durationTargetSchema = z.object({
  kind: z
    .literal('duration')
    .describe(
      parameterDescription({
        description: '仅等待指定时长，不检查外部目标。',
      })
    ),
})

export const backgroundTaskTargetSchema = z.object({
  kind: z.literal('background_task'),
  taskId: z.string().min(1).max(160).describe(
    parameterDescription({
      description: '后台任务 id 或命令运行 id。',
    })
  ),
  expected: z
    .enum(['running', 'exited', 'output_includes'])
    .optional()
    .describe(
      parameterDescription({
        description: '要观察的后台任务条件。',
        values: [
          'running：任务仍在运行。',
          'exited：任务已退出。',
          'output_includes：近期输出包含 textIncludes。',
        ],
        notes: ['提供 textIncludes 时默认 output_includes，否则默认 exited。'],
      })
    ),
  textIncludes: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe(
      parameterDescription({
        description: '近期后台输出必须包含的文本。',
        usage: ['expected=output_includes 时使用。'],
      })
    ),
})

export const commandRunTargetSchema = z.object({
  kind: z.literal('command_run'),
  runId: z.string().min(1).max(160).describe(
    parameterDescription({
      description: 'command_runs 返回的命令运行 id。',
    })
  ),
  expected: z
    .enum(['running', 'finished', 'passed', 'failed', 'timed-out'])
    .optional()
    .describe(
      parameterDescription({
        description: '要观察的命令状态。',
        values: [
          'running：仍在运行。',
          'finished：已结束。',
          'passed：成功结束。',
          'failed：失败结束。',
          'timed-out：超时结束。',
        ],
        notes: ['默认 finished。'],
      })
    ),
})

export const portTargetSchema = z.object({
  kind: z.literal('port'),
  port: z.number().int().min(1).max(65_535),
  host: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe(
      parameterDescription({
        description: '可选的本地地址匹配条件。',
        notes: ['例如 127.0.0.1。'],
      })
    ),
  expected: z.enum(['open', 'closed']).describe(
    parameterDescription({
      description: '本地端口期望状态。',
      values: ['open：端口已开放。', 'closed：端口已关闭。'],
    })
  ),
})

export const httpTargetSchema = z.object({
  kind: z.literal('http'),
  url: z.string().url().max(2_000),
  expectedStatus: z.number().int().min(100).max(599).optional(),
  textIncludes: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe(
      parameterDescription({
        description: 'HTTP 响应正文中必须出现的文本。',
      })
    ),
})

export const fileTargetSchema = z.object({
  kind: z.literal('file'),
  path: z
    .string()
    .min(1)
    .max(1_000)
    .describe(
      parameterDescription({
        description: '要观察的文件路径。',
        usage: ['传工作区相对路径，或当前工作区 root 内的绝对路径。'],
      })
    ),
  expected: z.enum(['exists', 'modified']).describe(
    parameterDescription({
      description: '文件期望状态。',
      values: ['exists：文件存在。', 'modified：文件在基线时间之后被修改。'],
    })
  ),
  sinceMtimeMs: z
    .number()
    .finite()
    .nonnegative()
    .optional()
    .describe(
      parameterDescription({
        description: 'expected=modified 的修改时间基线。',
        notes: ['默认等待开始时间。'],
      })
    ),
})

export const browserPageTargetSchema = z.object({
  kind: z.literal('browser_page'),
  expected: z.enum(['loaded', 'url_changed', 'text_visible']).describe(
    parameterDescription({
      description: '浏览器页面期望状态。',
      values: [
        'loaded：页面完成加载。',
        'url_changed：URL 相对基线发生变化。',
        'text_visible：指定文本可见。',
      ],
    })
  ),
  previousUrl: z
    .string()
    .max(2_000)
    .optional()
    .describe(
      parameterDescription({
        description: 'expected=url_changed 的基线 URL。',
        notes: ['默认第一次观察到的 URL。'],
      })
    ),
  text: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe(
      parameterDescription({
        description: '要等待可见的文本。',
        usage: ['expected=text_visible 时使用。'],
      })
    ),
})

export const waitTargetSchema = z.discriminatedUnion('kind', [
  durationTargetSchema,
  backgroundTaskTargetSchema,
  commandRunTargetSchema,
  portTargetSchema,
  httpTargetSchema,
  fileTargetSchema,
  browserPageTargetSchema,
])

export const waitForObservationSchema = z.object({
  reason: z
    .string()
    .min(1)
    .max(500)
    .describe(
      parameterDescription({
        description: '为什么需要等待。',
        notes: ['会显示在诊断信息中，应保持具体。'],
      })
    ),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(MAX_TIMEOUT_MS)
    .optional()
    .describe(
      parameterDescription({
        description: '最长等待时间。',
        notes: [`默认 ${DEFAULT_TIMEOUT_MS}ms。`],
      })
    ),
  intervalMs: z
    .number()
    .int()
    .min(1)
    .max(MAX_INTERVAL_MS)
    .optional()
    .describe(
      parameterDescription({
        description: '轮询间隔。',
        notes: [`默认 ${DEFAULT_INTERVAL_MS}ms。`],
      })
    ),
  target: waitTargetSchema,
})

export type WaitForObservationInput = z.infer<typeof waitForObservationSchema>
export type WaitTarget = WaitForObservationInput['target']

export interface Observation {
  kind: WaitTarget['kind']
  matched: boolean
  summary: string
  evidence: Nullable<Record<string, unknown>>
}

export interface WaitForObservationResult {
  status: 'observed' | 'timeout' | 'aborted'
  elapsedMs: number
  attempts: number
  reason: string
  targetKind: WaitTarget['kind']
  observation: Observation
  nextSuggestedAction: Nullable<string>
}

export type Observer = () => Promise<Observation>

export function buildResult(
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

export function buildNextSuggestedAction(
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

export function buildInitialObservation(target: WaitTarget): Observation {
  return {
    kind: target.kind,
    matched: false,
    summary: 'Observation has not run yet.',
    evidence: null,
  }
}

export function createObserver(target: WaitTarget, ctx: ToolContext, startedAt: number): Observer {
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

export async function observeBackgroundTask(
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

export function buildBackgroundTaskMissSummary(
  target: Extract<WaitTarget, { kind: 'background_task' }>,
  task: SystemBackgroundTaskRecord,
  expected: 'running' | 'exited' | 'output_includes'
): string {
  if (expected === 'output_includes') {
    return `Background task ${target.taskId} output does not include "${target.textIncludes ?? ''}" yet.`
  }

  return `Background task ${target.taskId} is ${task.status}; waiting for ${expected}.`
}

export function backgroundTaskEvidence(task: SystemBackgroundTaskRecord): Record<string, unknown> {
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

export async function observeCommandRun(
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

export function commandRunEvidence(run: SystemCommandRunRecord): Record<string, unknown> {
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

export async function observePort(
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

export function portEvidence(port: SystemOpenPortInfo): Record<string, unknown> {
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

export async function observeHttp(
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

export function buildHttpMissSummary(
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

export async function observeFile(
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

export function createBrowserPageObserver(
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

export function requireWorkspaceRoot(ctx: ToolContext): string {
  if (!ctx.hasWorkspaceRoot()) {
    throw new AppError('VALIDATION', 'File observation requires an active workspace root.')
  }

  return ctx.workspace.getRootPath()
}

export function resolveWorkspaceFilePath(rootPath: string, inputPath: string): string {
  const filePath = isAbsolute(inputPath) ? resolve(inputPath) : resolve(rootPath, inputPath)
  if (!isPathInsideRoot(rootPath, filePath)) {
    throw new AppError('PERMISSION', `File observation path is outside the workspace: ${inputPath}`)
  }

  return filePath
}

export function buildTextExcerpt(text: string, needle: string): string {
  const index = text.indexOf(needle)
  if (index < 0) {
    return text.slice(0, TEXT_EXCERPT_CHARS)
  }

  const start = Math.max(0, index - Math.floor(TEXT_EXCERPT_CHARS / 2))
  return text.slice(start, start + TEXT_EXCERPT_CHARS)
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

