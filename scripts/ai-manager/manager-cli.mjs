#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { findProjectRoot, writeJsonFile } from '../quality/common.mjs'
import {
  arrayStringFlag,
  booleanFlag,
  numberFlag,
  parseFlagArgs,
  stringFlag,
} from '../self-iteration/lib/arg-parser.mjs'
import { readHttpJson } from '../self-iteration/lib/http-json.mjs'

const DefaultGatewayUrl = 'http://127.0.0.1:8788'

const ManagerFlagSpecs = [
  booleanFlag(['--help', '-h'], 'help'),
  booleanFlag(['--json'], 'json'),
  booleanFlag(['--include-system-prompt'], 'includeSystemPrompt'),
  booleanFlag(['--no-system-prompt'], 'includeSystemPrompt', false),
  booleanFlag(['--include-tool-schemas'], 'includeToolSchemas'),
  booleanFlag(['--no-tool-schemas'], 'includeToolSchemas', false),
  booleanFlag(['--prefer-live-context'], 'preferLiveContext'),
  booleanFlag(['--force-synthetic-context'], 'preferLiveContext', false),
  booleanFlag(['--no-record'], 'recordEvent', false),
  stringFlag(['--url', '--gateway-url'], 'url'),
  stringFlag(['--file'], 'file'),
  stringFlag(['--workspace-root'], 'workspaceRoot'),
  stringFlag(['--task-id'], 'taskId'),
  stringFlag(['--run-id'], 'runId'),
  stringFlag(['--session-id'], 'sessionId'),
  numberFlag(['--limit'], 'limit'),
  stringFlag(['--instruction', '--message'], 'instruction'),
  stringFlag(['--intent'], 'intent'),
  stringFlag(['--action'], 'action'),
  stringFlag(['--capability-id'], 'capabilityId'),
  stringFlag(['--directive-id'], 'directiveId'),
  stringFlag(['--actor-id'], 'actorId'),
  stringFlag(['--actor-kind'], 'actorKind'),
  stringFlag(['--actor-label'], 'actorLabel'),
  stringFlag(['--execution-profile-json'], 'executionProfileJson'),
  stringFlag(['--plugin-profile-json'], 'pluginProfileJson'),
  stringFlag(['--permission-profile-json'], 'permissionProfileJson'),
  stringFlag(['--supervisor-profile-json'], 'supervisorProfileJson'),
  stringFlag(['--params-json'], 'paramsJson'),
  arrayStringFlag(['--observation'], 'observations'),
  arrayStringFlag(['--completed-action'], 'completedActions'),
  stringFlag(['--output'], 'output'),
]

function parseArgs(argv) {
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help'
  return parseFlagArgs(
    argv,
    {
      actorId: 'external-ai',
      actorKind: 'external-ai',
      actorLabel: null,
      action: null,
      capabilityId: null,
      command,
      completedActions: [],
      directiveId: null,
      executionProfileJson: null,
      file: null,
      help: command === 'help',
      includeSystemPrompt: true,
      includeToolSchemas: true,
      instruction: null,
      intent: 'inspect',
      json: false,
      limit: 50,
      observations: [],
      output: null,
      paramsJson: null,
      permissionProfileJson: null,
      pluginProfileJson: null,
      preferLiveContext: true,
      recordEvent: true,
      runId: null,
      sessionId: null,
      supervisorProfileJson: null,
      taskId: null,
      url: null,
      workspaceRoot: null,
    },
    ManagerFlagSpecs,
    {
      startIndex: command === 'help' ? 0 : 1,
      label: 'ai-manager CLI argument',
    }
  )
}

function printHelp() {
  console.info('Usage:')
  console.info('  node scripts/ai-manager/manager-cli.mjs manifest [--json]')
  console.info('  node scripts/ai-manager/manager-cli.mjs history --workspace-root <path> [--task-id <id>] [--limit 50] [--json]')
  console.info('  node scripts/ai-manager/manager-cli.mjs action --workspace-root <path> --task-id <id> --action <capability-action> --params-json <json> [--directive-id <id>] [--json]')
  console.info('  node scripts/ai-manager/manager-cli.mjs action-history --workspace-root <path> [--task-id <id>] [--directive-id <id>] [--json]')
  console.info('  node scripts/ai-manager/manager-cli.mjs directive --workspace-root <path> --task-id <id> --instruction <text> [--intent inspect|act|verify|repair|promote|handoff|configure|monitor] [--json]')
  console.info('  node scripts/ai-manager/manager-cli.mjs directive --file <directive.json> [--json]')
  console.info('')
  console.info('This is the stable AI Manager control-plane CLI. External AI and future internal AI stewards should use this instead of directly depending on self-iteration command names.')
}

function gatewayUrl(options) {
  return (options.url ?? process.env.VELAROS_AI_MANAGER_GATEWAY_URL ?? DefaultGatewayUrl).replace(/\/+$/, '')
}

function optionalJson(value, label) {
  if (!value) return undefined
  try {
    return JSON.parse(value)
  } catch (error) {
    throw new Error(`${label} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function optionalValue(value) {
  return value === null || value === undefined ? undefined : value
}

function readDirectiveFile(rootDir, filePath) {
  if (!filePath) return null
  const raw = filePath === '-' ? readFileSync(0, 'utf-8') : readFileSync(resolve(rootDir, filePath), 'utf-8')
  return raw.trim() ? JSON.parse(raw) : {}
}

function directiveFromOptions(rootDir, options) {
  const fromFile = readDirectiveFile(rootDir, options.file)
  if (fromFile) return fromFile

  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for directive.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for directive.')
  }
  if (!options.instruction || !String(options.instruction).trim()) {
    throw new Error('--instruction is required for directive.')
  }

  return {
    target: {
      kind: 'self-iteration-task',
      workspaceRoot: options.workspaceRoot,
      taskId: options.taskId,
      runId: optionalValue(options.runId),
      sessionId: optionalValue(options.sessionId),
    },
    actor: {
      id: options.actorId,
      kind: options.actorKind,
      label: optionalValue(options.actorLabel),
    },
    instruction: options.instruction,
    intent: options.intent,
    observations: options.observations,
    completedActions: options.completedActions,
    executionProfile: optionalJson(options.executionProfileJson, '--execution-profile-json'),
    pluginProfile: optionalJson(options.pluginProfileJson, '--plugin-profile-json'),
    permissionProfile: optionalJson(options.permissionProfileJson, '--permission-profile-json'),
    supervisorProfile: optionalJson(options.supervisorProfileJson, '--supervisor-profile-json'),
    includeSystemPrompt: options.includeSystemPrompt,
    includeToolSchemas: options.includeToolSchemas,
    preferLiveContext: options.preferLiveContext,
    recordEvent: options.recordEvent,
  }
}

function targetFromOptions(options, label) {
  if (!options.workspaceRoot) {
    throw new Error(`--workspace-root is required for ${label}.`)
  }
  if (!options.taskId) {
    throw new Error(`--task-id is required for ${label}.`)
  }

  return {
    kind: 'self-iteration-task',
    workspaceRoot: options.workspaceRoot,
    taskId: options.taskId,
    runId: optionalValue(options.runId),
    sessionId: optionalValue(options.sessionId),
  }
}

function actorFromOptions(options) {
  return {
    id: options.actorId,
    kind: options.actorKind,
    label: optionalValue(options.actorLabel),
  }
}

function actionFromOptions(rootDir, options) {
  const fromFile = readDirectiveFile(rootDir, options.file)
  if (fromFile) return fromFile

  if (!options.action && !options.capabilityId) {
    throw new Error('--action or --capability-id is required for action.')
  }

  return {
    target: targetFromOptions(options, 'action'),
    actor: actorFromOptions(options),
    action: optionalValue(options.action),
    capabilityId: optionalValue(options.capabilityId),
    directiveId: optionalValue(options.directiveId),
    params: optionalJson(options.paramsJson, '--params-json') ?? {},
    executionProfile: optionalJson(options.executionProfileJson, '--execution-profile-json'),
    pluginProfile: optionalJson(options.pluginProfileJson, '--plugin-profile-json'),
    permissionProfile: optionalJson(options.permissionProfileJson, '--permission-profile-json'),
    supervisorProfile: optionalJson(options.supervisorProfileJson, '--supervisor-profile-json'),
  }
}

async function runManagerCommand(rootDir, options) {
  const baseUrl = gatewayUrl(options)
  switch (options.command) {
    case 'manifest':
      return readHttpJson(new URL('/ai-manager/manifest', `${baseUrl}/`).toString())
    case 'history': {
      if (!options.workspaceRoot) {
        throw new Error('--workspace-root is required for history.')
      }
      const historyUrl = new URL('/ai-manager/directives', `${baseUrl}/`)
      historyUrl.searchParams.set('workspaceRoot', options.workspaceRoot)
      if (options.taskId) historyUrl.searchParams.set('taskId', options.taskId)
      if (Number.isFinite(options.limit)) historyUrl.searchParams.set('limit', String(options.limit))
      return readHttpJson(historyUrl.toString())
    }
    case 'action':
      return readHttpJson(new URL('/ai-manager/actions', `${baseUrl}/`).toString(), {
        method: 'POST',
        body: actionFromOptions(rootDir, options),
      })
    case 'action-history': {
      if (!options.workspaceRoot) {
        throw new Error('--workspace-root is required for action-history.')
      }
      const actionHistoryUrl = new URL('/ai-manager/actions', `${baseUrl}/`)
      actionHistoryUrl.searchParams.set('workspaceRoot', options.workspaceRoot)
      if (options.taskId) actionHistoryUrl.searchParams.set('taskId', options.taskId)
      if (options.directiveId) actionHistoryUrl.searchParams.set('directiveId', options.directiveId)
      if (Number.isFinite(options.limit)) actionHistoryUrl.searchParams.set('limit', String(options.limit))
      return readHttpJson(actionHistoryUrl.toString())
    }
    case 'directive':
      return readHttpJson(new URL('/ai-manager/directives', `${baseUrl}/`).toString(), {
        method: 'POST',
        body: directiveFromOptions(rootDir, options),
      })
    default:
      throw new Error(`Unknown AI manager command: ${options.command}`)
  }
}

function printTextResult(result) {
  const payload = result.directive ?? result.manifest ?? result
  if (payload.kind === 'velaros.aiManagerManifest') {
    console.info(payload.title)
    console.info(`Backends: ${payload.backends.length}`)
    console.info(`Capabilities: ${payload.capabilities.length}`)
    return
  }

  if (payload.kind === 'velaros.aiManagerDirectiveResult') {
    console.info(`AI manager directive: ${payload.intent}`)
    console.info(`Target: ${payload.target.kind} ${payload.target.taskId ?? '-'}`)
    console.info(`Context: ${payload.runtimeContext?.source ?? 'none'}`)
    console.info(`Action routes: ${payload.actionRoutes.length}`)
    return
  }

  if (payload.kind === 'velaros.aiManagerActionResult') {
    console.info(`AI manager action: ${payload.action}`)
    console.info(`Target: ${payload.target.kind} ${payload.target.taskId ?? '-'}`)
    console.info(`Output: ${payload.outputKind}`)
    console.info(`Next actions: ${payload.nextActions.length}`)
    return
  }

  if (payload.kind === 'velaros.aiManagerDirectiveHistory') {
    console.info(`AI manager directive history: ${payload.recordCount}`)
    for (const record of payload.records) {
      console.info(`${record.directiveId} ${record.status} ${record.intent} ${record.target.taskId ?? '-'}`)
    }
    return
  }

  if (payload.kind === 'velaros.aiManagerActionHistory') {
    console.info(`AI manager action history: ${payload.recordCount}`)
    for (const record of payload.records) {
      console.info(`${record.actionId} ${record.status} ${record.action} ${record.target.taskId ?? '-'}`)
    }
    return
  }

  console.info(JSON.stringify(result, null, 2))
}

async function main() {
  const rootDir = findProjectRoot()
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  const result = await runManagerCommand(rootDir, options)
  if (options.output) {
    writeJsonFile(resolve(rootDir, options.output), result)
  }
  if (options.json) {
    console.info(JSON.stringify(result, null, 2))
  } else {
    printTextResult(result)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}

export { actionFromOptions, directiveFromOptions, parseArgs, runManagerCommand }
