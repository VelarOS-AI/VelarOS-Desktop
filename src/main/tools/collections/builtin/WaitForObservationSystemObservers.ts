import type {
  SystemBackgroundTaskRecord,
  SystemCommandRunRecord,
  SystemOpenPortInfo,
} from '@velaros/core/types'

import type { ToolContext } from '../../ToolTypes'

import type { Observation, WaitTarget } from './WaitForObservation'

export async function observeBackgroundTask(
  target: Extract<WaitTarget, { kind: 'background_task' }>,
  ctx: ToolContext
): Promise<Observation> {
  const tasks = await ctx.system.listBackgroundTasks({ limit: 100, onlyRunning: false })
  const task = tasks.find(
    (candidate) => candidate.id === target.taskId || candidate.runId === target.taskId
  )
  const expected = target.expected ?? (target.textIncludes ? 'output_includes' : 'exited')

  if (!task)
    return {
      kind: 'background_task',
      matched: false,
      summary: `Background task ${target.taskId} was not found.`,
      evidence: null,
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
  if (expected === 'output_includes')
    return `Background task ${target.taskId} output does not include "${target.textIncludes ?? ''}" yet.`

  return `Background task ${target.taskId} is ${task.status}; waiting for ${expected}.`
}

function backgroundTaskEvidence(task: SystemBackgroundTaskRecord): Record<string, any> {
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

  if (!run)
    return {
      kind: 'command_run',
      matched: false,
      summary: `Command run ${target.runId} was not found.`,
      evidence: null,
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

function commandRunEvidence(run: SystemCommandRunRecord): Record<string, any> {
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
      host: toNullable(target.host),
      open,
      entries: matchingPorts.map(portEvidence),
    },
  }
}

function portEvidence(port: SystemOpenPortInfo): Record<string, any> {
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
