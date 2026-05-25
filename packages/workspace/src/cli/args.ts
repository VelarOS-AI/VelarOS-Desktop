import { WorkspaceCliError, type WorkspaceCliRequest } from './types.js'

const JsonCommands = new Set(['tools'])

function valueAfter(argv: string[], name: string): string | null {
  const index = argv.indexOf(name)
  if (index < 0) return null
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw new WorkspaceCliError('ARGUMENT_ERROR', `${name} requires a value.`, 2, { flag: name })
  }
  return value
}

function hasFlag(argv: string[], name: string): boolean {
  return argv.includes(name)
}

function numberFlag(argv: string[], name: string): number | undefined {
  const value = valueAfter(argv, name)
  if (value === null) return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    throw new WorkspaceCliError('ARGUMENT_ERROR', `${name} must be a number.`, 2, {
      flag: name,
      value,
    })
  }
  return parsed
}

function stringFlag(argv: string[], name: string): string | null {
  return valueAfter(argv, name)
}

function splitCsv(value: string | null): string[] | undefined {
  if (!value) return undefined
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return items.length > 0 ? items : undefined
}

function baseRequest(
  command: WorkspaceCliRequest['command'],
  argv: string[],
  args: Record<string, unknown>
): WorkspaceCliRequest {
  const explicitJson = hasFlag(argv, '--json')
  return {
    command,
    json: explicitJson || JsonCommands.has(argv[0] ?? ''),
    cwd: stringFlag(argv, '--cwd'),
    args,
  }
}

function requirePositional(argv: string[], index: number, message: string): string {
  const value = argv[index]
  if (!value || value.startsWith('--')) {
    throw new WorkspaceCliError('ARGUMENT_ERROR', message, 2)
  }
  return value
}

export function parseWorkspaceCliArgs(argv: string[]): WorkspaceCliRequest {
  const command = argv[0] ?? 'help'

  if (command === 'help' || command === '--help' || command === '-h') {
    return baseRequest('help', argv, {})
  }

  if (command === 'status' || command === 'journal') {
    return baseRequest(command, argv, {})
  }

  if (command === 'read') {
    return baseRequest('read', argv, {
      path: requirePositional(argv, 1, 'read requires <path>.'),
      startLine: numberFlag(argv, '--start'),
      endLine: numberFlag(argv, '--end'),
      maxBytes: numberFlag(argv, '--max-bytes'),
    })
  }

  if (command === 'search') {
    return baseRequest('search', argv, {
      query: requirePositional(argv, 1, 'search requires <query>.'),
      regex: hasFlag(argv, '--regex'),
    })
  }

  if (command === 'symbols') {
    return baseRequest('symbols', argv, {
      path: requirePositional(argv, 1, 'symbols requires <path>.'),
    })
  }

  if (command === 'resolve') {
    return baseRequest('resolve', argv, {
      path: requirePositional(argv, 1, 'resolve requires <path>.'),
      exact: stringFlag(argv, '--exact'),
      symbol: stringFlag(argv, '--symbol'),
      kind: stringFlag(argv, '--kind'),
    })
  }

  if (command === 'prepare-edit' || command === 'commit-edit') {
    return baseRequest(command, argv, {
      input: stringFlag(argv, '--input'),
    })
  }

  if (command === 'apply' || command === 'diff' || command === 'rollback') {
    return baseRequest(command, argv, {
      transactionId: requirePositional(argv, 1, `${command} requires <transactionId>.`),
    })
  }

  if (command === 'validate') {
    return baseRequest('validate', argv, {
      transactionId: stringFlag(argv, '--transaction-id'),
      paths: splitCsv(stringFlag(argv, '--paths')),
    })
  }

  if (command === 'tools') {
    const action = argv[1]
    if (action === 'list') {
      return baseRequest('tools.list', argv, {})
    }
    if (action === 'call') {
      return baseRequest('tools.call', argv, {
        toolName: requirePositional(argv, 2, 'tools call requires <toolName>.'),
        argsJson: stringFlag(argv, '--args-json'),
        argsFile: stringFlag(argv, '--args-file'),
      })
    }
    if (action === 'workflow') {
      return baseRequest('tools.workflow', argv, {
        stepsJson: stringFlag(argv, '--steps-json'),
        stepsFile: stringFlag(argv, '--steps-file'),
      })
    }
  }

  throw new WorkspaceCliError('UNKNOWN_COMMAND', `Unknown command: ${command}`, 2, { command })
}
