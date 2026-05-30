import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import {
  formatVelarosCliError,
  formatVelarosCliSuccess,
  VelarosCliError,
  type VelarosCliErrorEnvelope,
  type VelarosCliRunOptions,
  type VelarosCliRunResult,
  VelarosCliSchemaVersion,
} from '@velaros/core/cli'

interface ScriptCommand {
  readonly script: string
  readonly leadingArgs?: readonly string[]
  readonly summary: string
  readonly forwardJsonFlag?: boolean
}

const QualityHelp = `VelarOS Quality CLI

Commands:
  help
  select ...
  changed ...
  verify ...
  all ...
  run ...
  status ...
  explain ...
  report ...
`

const QualityCommands: Record<string, ScriptCommand> = {
  select: {
    script: 'scripts/quality/select.mjs',
    summary: 'Select quality suites from the current workspace state.',
  },
  changed: {
    script: 'scripts/quality/run.mjs',
    leadingArgs: ['--changed'],
    summary: 'Run the changed-files quality gate.',
  },
  verify: {
    script: 'scripts/quality/run.mjs',
    leadingArgs: ['--changed'],
    summary: 'Alias for the changed-files quality gate.',
  },
  all: {
    script: 'scripts/quality/run.mjs',
    leadingArgs: ['--all'],
    summary: 'Run every registered quality suite.',
  },
  run: {
    script: 'scripts/quality/run.mjs',
    summary: 'Run the quality gate with explicit flags.',
  },
  status: {
    script: 'scripts/quality/status.mjs',
    summary: 'Read the latest quality status.',
  },
  explain: {
    script: 'scripts/quality/explain.mjs',
    summary: 'Explain the latest quality status.',
  },
  report: {
    script: 'scripts/quality/report.mjs',
    summary: 'Regenerate the latest quality report.',
  },
}

export async function runQualityCli(
  argv: string[],
  options: VelarosCliRunOptions = {}
): Promise<VelarosCliRunResult> {
  return runScriptNamespaceCli({
    namespace: 'quality',
    argv,
    options,
    commands: QualityCommands,
    helpText: QualityHelp,
  })
}

interface RunScriptNamespaceInput {
  namespace: string
  argv: string[]
  options: VelarosCliRunOptions
  commands: Record<string, ScriptCommand>
  helpText: string
}

async function runScriptNamespaceCli(input: RunScriptNamespaceInput): Promise<VelarosCliRunResult> {
  const startedAt = Date.now()
  const json = input.argv.includes('--json')
  const cwd = input.options.cwd ?? process.cwd()
  const request = parseScriptNamespaceArgs(input.argv)
  const commandName = request.command

  try {
    if (isHelpCommand(commandName)) {
      return formatVelarosCliSuccess({
        namespace: input.namespace,
        command: 'help',
        cwd,
        durationMs: Date.now() - startedAt,
        result: {
          commands: Object.entries(input.commands).map(([name, command]) => ({
            name,
            summary: command.summary,
          })),
        },
        json,
        text: input.helpText,
      })
    }

    const command = input.commands[commandName]
    if (!command) {
      throw new VelarosCliError(
        'UNKNOWN_COMMAND',
        `Unknown ${input.namespace} command: ${commandName}`,
        2,
        {
          namespace: input.namespace,
          command: commandName,
          availableCommands: ['help', ...Object.keys(input.commands)],
        }
      )
    }

    const rootDir = findProjectRoot(cwd)
    const result = runNodeScript({
      rootDir,
      command,
      argv: request.scriptArgs,
    })
    const durationMs = Date.now() - startedAt

    if (result.exitCode !== 0) {
      return formatScriptFailure({
        namespace: input.namespace,
        command: commandName,
        json,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        signal: result.signal,
      })
    }

    return formatVelarosCliSuccess({
      namespace: input.namespace,
      command: commandName,
      cwd: rootDir,
      durationMs,
      result: {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
      },
      json,
      text: result.stdout || result.stderr || `${input.namespace} ${commandName} completed.`,
    })
  } catch (error) {
    return formatVelarosCliError(error, json)
  }
}

function parseScriptNamespaceArgs(argv: string[]): { command: string; scriptArgs: string[] } {
  const commandIndex = argv.findIndex((arg) => !arg.startsWith('-'))
  if (commandIndex === -1) {
    return {
      command: 'help',
      scriptArgs: argv,
    }
  }

  return {
    command: argv[commandIndex],
    scriptArgs: [...argv.slice(0, commandIndex), ...argv.slice(commandIndex + 1)],
  }
}

function isHelpCommand(commandName: string): boolean {
  return commandName === 'help' || commandName === '--help' || commandName === '-h'
}

function findProjectRoot(startDir: string): string {
  let currentDir = resolve(startDir)

  while (true) {
    if (
      existsSync(resolve(currentDir, 'package.json')) &&
      existsSync(resolve(currentDir, 'scripts', 'quality'))
    ) {
      return currentDir
    }

    const parentDir = dirname(currentDir)
    if (parentDir === currentDir) {
      throw new VelarosCliError('PROJECT_ROOT_NOT_FOUND', 'Unable to locate VelarOS project root.', 1, {
        startDir,
      })
    }
    currentDir = parentDir
  }
}

interface RunNodeScriptInput {
  rootDir: string
  command: ScriptCommand
  argv: string[]
}

interface RunNodeScriptResult {
  exitCode: number
  stdout: string
  stderr: string
  signal: Nullable<NodeJS.Signals>
}

function runNodeScript(input: RunNodeScriptInput): RunNodeScriptResult {
  const scriptPath = resolve(input.rootDir, input.command.script)
  if (!existsSync(scriptPath)) {
    throw new VelarosCliError('SCRIPT_NOT_FOUND', `CLI backing runner is missing: ${input.command.script}`, 1, {
      script: input.command.script,
    })
  }

  const argv = isFalse(input.command.forwardJsonFlag) ? input.argv.filter((arg) => arg !== '--json') : input.argv
  const child = spawnSync(process.execPath, [scriptPath, ...(input.command.leadingArgs ?? []), ...argv], {
    cwd: input.rootDir,
    encoding: 'utf8',
    env: process.env,
  })

  if (child.error) {
    throw new VelarosCliError('SCRIPT_EXECUTION_ERROR', child.error.message, 1, {
      script: input.command.script,
    })
  }

  return {
    exitCode: child.status ?? 1,
    stdout: child.stdout,
    stderr: child.stderr,
    signal: child.signal,
  }
}

interface FormatScriptFailureInput {
  namespace: string
  command: string
  json: boolean
  exitCode: number
  stdout: string
  stderr: string
  signal: Nullable<NodeJS.Signals>
}

function formatScriptFailure(input: FormatScriptFailureInput): VelarosCliRunResult {
  const envelope: VelarosCliErrorEnvelope = {
    schemaVersion: VelarosCliSchemaVersion,
    kind: 'velaros.cli.error',
    status: 'error',
    error: {
      code: 'COMMAND_FAILED',
      message: `${input.namespace} ${input.command} failed.`,
      details: {
        namespace: input.namespace,
        command: input.command,
        exitCode: input.exitCode,
        signal: input.signal,
        stdout: input.stdout,
        stderr: input.stderr,
      },
    },
  }

  return {
    envelope,
    text: input.json
      ? `${JSON.stringifyPretty(envelope)}\n`
      : input.stderr || input.stdout || `${input.namespace} ${input.command} failed.\n`,
    exitCode: input.exitCode,
  }
}
