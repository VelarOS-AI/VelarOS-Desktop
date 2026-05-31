import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

import {
  formatVelarosCliError,
  formatVelarosCliSuccess,
  VelarosCliError,
  type VelarosCliRunOptions,
  type VelarosCliRunResult,
} from '@velaros/core/cli'
import { asRecord as readJsonRecordValue } from '@velaros/core/utils/unknownJsonRecord'

const TaskArtifactRoot = '.velaros/agent-runs'
const AgentCommandNames = ['help', 'manifest', 'status', 'run', 'verify'] as const

const AgentCommandSummaries: Record<(typeof AgentCommandNames)[number], string> = {
  help: 'Show the Agent CLI command surface.',
  manifest: 'Print the built-in Agent CLI manifest.',
  status: 'Read the latest or selected agent task artifact status.',
  run: 'Run quality gates and write an agent-run artifact.',
  verify: 'Alias for agent run with the changed-files quality policy.',
}

const AgentHelp = `VelarOS Agent CLI

Commands:
  help
  manifest ...
  status --workspace-root <path> [--task-id <id>|--latest] [--full] [--json]
  run --workspace-root <path> [--policy changed|all] [--json]
  verify --workspace-root <path> [--json]
`

export async function runAgentCli(
  argv: string[],
  options: VelarosCliRunOptions = {}
): Promise<VelarosCliRunResult> {
  const startedAt = Date.now()
  const json = argv.includes('--json')
  const cwd = options.cwd ?? process.cwd()
  const request = parseAgentArgs(argv)

  try {
    if (isHelpCommand(request.command)) {
      return formatVelarosCliSuccess({
        namespace: 'agent',
        command: 'help',
        cwd,
        durationMs: Date.now() - startedAt,
        result: {
          commands: AgentCommandNames.map((name) => ({
            name,
            summary: AgentCommandSummaries[name],
          })),
        },
        json,
        text: AgentHelp,
      })
    }

    if (request.command === 'manifest') {
      return formatVelarosCliSuccess({
        namespace: 'agent',
        command: 'manifest',
        cwd,
        durationMs: Date.now() - startedAt,
        result: {
          namespace: 'agent',
          commands: [...AgentCommandNames],
          status: 'ready',
          entrypoint: 'velaros agent',
          artifactRoot: TaskArtifactRoot,
        },
        json,
        text: AgentHelp,
      })
    }

    if (request.command === 'status') {
      const result = readAgentTaskStatus(request.args, cwd)
      return formatVelarosCliSuccess({
        namespace: 'agent',
        command: 'status',
        cwd: result.workspaceRoot,
        durationMs: Date.now() - startedAt,
        result,
        json,
        text: `${result.taskId}: ${result.status}\n`,
      })
    }

    if (request.command === 'run' || request.command === 'verify') {
      const result = executeAgentQualityRun(request.command, request.args, cwd)
      return formatVelarosCliSuccess({
        namespace: 'agent',
        command: request.command,
        cwd: result.workspaceRoot,
        durationMs: Date.now() - startedAt,
        result,
        json,
        text: `${result.taskId}: ${result.status}\n`,
      })
    }

    throw new VelarosCliError('UNKNOWN_COMMAND', `Unknown agent command: ${request.command}`, 2, {
      namespace: 'agent',
      command: request.command,
      availableCommands: AgentCommandNames,
    })
  } catch (error) {
    return formatVelarosCliError(error, json)
  }
}

function parseAgentArgs(argv: string[]): { command: string; args: string[] } {
  const commandIndex = argv.findIndex((arg) => !arg.startsWith('-'))
  if (commandIndex === -1) {
    return {
      command: 'help',
      args: argv,
    }
  }

  return {
    command: argv[commandIndex],
    args: [...argv.slice(0, commandIndex), ...argv.slice(commandIndex + 1)],
  }
}

function isHelpCommand(commandName: string): boolean {
  return commandName === 'help' || commandName === '--help' || commandName === '-h'
}

interface AgentTaskStatusResult {
  workspaceRoot: string
  taskId: string
  status: string
  taskJsonPath: string
  ledger?: Record<string, unknown>
}

interface AgentQualityRunResult extends AgentTaskStatusResult {
  policy: string
  qualityExitCode: number
}

function executeAgentQualityRun(
  command: 'run' | 'verify',
  args: string[],
  cwd: string
): AgentQualityRunResult {
  const workspaceRoot = resolve(readOption(args, '--workspace-root') ?? cwd)
  const policy =
    command === 'verify'
      ? 'changed'
      : (readOption(args, '--policy') ?? 'changed').trim().toLowerCase()
  if (policy !== 'changed' && policy !== 'all') {
    throw new VelarosCliError('INVALID_ARGUMENT', `Unsupported policy: ${policy}`, 2, { policy })
  }

  const rootDir = findProjectRoot(workspaceRoot)
  const qualityArgs = policy === 'all' ? ['--all'] : ['--changed']
  const qualityResult = spawnSync(process.execPath, ['scripts/quality/run.mjs', ...qualityArgs], {
    cwd: rootDir,
    encoding: 'utf8',
  })
  const taskId = randomUUID()
  const taskDir = resolve(workspaceRoot, TaskArtifactRoot, 'tasks', taskId)
  mkdirSync(taskDir, { recursive: true })
  const taskJsonPath = resolve(taskDir, 'task.json')
  const status = qualityResult.status === 0 ? 'passed' : 'failed'
  const artifact = {
    schemaVersion: 1,
    kind: 'velaros.agentRunTask',
    taskId,
    workspaceRoot,
    status,
    policy,
    createdAt: new Date().toISOString(),
    result: {
      status,
      qualityExitCode: qualityResult.status ?? 1,
      stdout: qualityResult.stdout ?? '',
      stderr: qualityResult.stderr ?? '',
    },
  }
  writeFileSync(taskJsonPath, JSON.stringify(artifact, null, 2), 'utf8')
  writeFileSync(
    resolve(workspaceRoot, TaskArtifactRoot, 'latest-task.json'),
    JSON.stringify(
      {
        taskId,
        taskJsonPath: `${TaskArtifactRoot}/tasks/${taskId}/task.json`,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  )

  return {
    workspaceRoot,
    taskId,
    status,
    taskJsonPath,
    policy,
    qualityExitCode: qualityResult.status ?? 1,
    ledger: artifact,
  }
}

function findProjectRoot(startDir: string): string {
  let currentDir = resolve(startDir)
  while (true) {
    if (existsSync(resolve(currentDir, 'package.json'))) {
      return currentDir
    }
    const parentDir = dirname(currentDir)
    if (parentDir === currentDir) {
      return startDir
    }
    currentDir = parentDir
  }
}

function readAgentTaskStatus(args: string[], cwd: string): AgentTaskStatusResult {
  const workspaceRoot = resolve(readOption(args, '--workspace-root') ?? cwd)
  const taskId = readOption(args, '--task-id')
  const full = hasFlag(args, '--full')
  const taskJsonPath = resolveTaskJsonPath(workspaceRoot, taskId)
  const ledger = readJsonRecord(taskJsonPath)
  const resultRecord = optionalRecord(ledger.result)
  const resolvedTaskId = readString(ledger, 'taskId') ?? taskId ?? 'unknown'
  const status = readString(resultRecord, 'status') ?? readString(ledger, 'status') ?? 'unknown'

  return {
    workspaceRoot,
    taskId: resolvedTaskId,
    status,
    taskJsonPath,
    ledger: optionalWhen(full, ledger),
  }
}

function resolveTaskJsonPath(workspaceRoot: string, taskId: Nullable<string>): string {
  if (taskId) {
    assertSafeTaskId(taskId)
    return resolve(workspaceRoot, TaskArtifactRoot, 'tasks', taskId, 'task.json')
  }

  const latestPath = resolve(workspaceRoot, TaskArtifactRoot, 'latest-task.json')
  const latest = readJsonRecord(latestPath)
  const taskJsonPath = readString(latest, 'taskJsonPath')
  if (taskJsonPath) {
    return resolve(workspaceRoot, taskJsonPath)
  }

  const latestTaskId = readString(latest, 'taskId')
  if (!latestTaskId) {
    throw new VelarosCliError('TASK_NOT_FOUND', 'Latest agent task pointer has no task id.', 1, {
      latestPath,
    })
  }
  assertSafeTaskId(latestTaskId)
  return resolve(workspaceRoot, TaskArtifactRoot, 'tasks', latestTaskId, 'task.json')
}

function assertSafeTaskId(taskId: string): void {
  if (!taskId.trim() || taskId.includes('/') || taskId.includes('\\') || taskId.includes('..')) {
    throw new VelarosCliError('INVALID_TASK_ID', `Invalid agent task id: ${taskId}`, 2, {
      taskId,
    })
  }
}

function readOption(args: string[], name: string): Nullable<string> {
  const index = args.indexOf(name)
  if (index === -1) return null
  const value = args[index + 1]
  if (!value || value.startsWith('-')) {
    throw new VelarosCliError('INVALID_ARGUMENT', `Missing value for ${name}.`, 2, {
      option: name,
    })
  }
  return value
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name)
}

function readJsonRecord(path: string): Record<string, unknown> {
  if (!existsSync(path)) {
    throw new VelarosCliError('TASK_NOT_FOUND', `Agent task artifact does not exist: ${path}`, 1, {
      path,
    })
  }

  try {
    const record = readJsonRecordValue(JSON.parse(readFileSync(path, 'utf8')))
    if (record) return record
    throw new VelarosCliError('INVALID_TASK_JSON', `Expected JSON object in ${path}.`, 1, {
      path,
    })
  } catch (error) {
    if (error instanceof VelarosCliError) throw error
    throw new VelarosCliError('INVALID_TASK_JSON', `Invalid agent task artifact JSON: ${path}`, 1, {
      path,
    })
  }
}

function optionalRecord(value: unknown): Record<string, unknown> {
  return readJsonRecordValue(value) ?? {}
}

function readString(record: Record<string, unknown>, key: string): Nullable<string> {
  const value = record[key]
  return isString(value) ? value : null
}
