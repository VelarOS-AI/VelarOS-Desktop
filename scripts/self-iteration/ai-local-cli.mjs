#!/usr/bin/env bun
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { booleanFlag, parseFlagArgs, stringFlag } from './lib/arg-parser.mjs'
import {
  buildWorkspaceToolManifest,
  cleanupWorkspaceToolSmoke,
  cleanupWorkspaceToolStress,
  runWorkspaceToolCall,
  runWorkspaceToolSmoke,
  runWorkspaceToolStress,
  runWorkspaceToolWorkflow,
} from './lib/workspace-tool-runner.mjs'

const CliKind = 'velaros.selfIterationLocalAiCli'

const LocalCliFlagSpecs = [
  booleanFlag(['--help', '-h'], 'help'),
  booleanFlag(['--json'], 'json'),
  booleanFlag(['--keep'], 'keep'),
  booleanFlag(['--full-output'], 'fullOutput'),
  booleanFlag(['--allow-high-risk'], 'allowHighRisk'),
  stringFlag(['--workspace-root'], 'workspaceRoot'),
  stringFlag(['--tool', '--name'], 'toolName'),
  stringFlag(['--args-json'], 'argsJson'),
  stringFlag(['--args-file', '--input'], 'argsFile'),
  stringFlag(['--steps-json'], 'stepsJson'),
  stringFlag(['--steps-file'], 'stepsFile'),
  stringFlag(['--permission-mode'], 'permissionMode'),
  stringFlag(['--output'], 'output'),
]

function parseArgs(argv) {
  const helpRequested = argv.includes('--help') || argv.includes('-h')
  const namespace = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help'
  const action =
    namespace !== 'help' && argv[1] && !argv[1].startsWith('-') ? argv[1] : 'help'
  const command = namespace === 'help' || helpRequested ? 'help' : `${namespace}:${action}`
  const firstFlagIndex = argv.findIndex((value) => value.startsWith('-'))
  const startIndex = command === 'help'
    ? firstFlagIndex === -1 ? argv.length : firstFlagIndex
    : 2

  return parseFlagArgs(
    argv,
    {
      allowHighRisk: false,
      argsFile: null,
      argsJson: null,
      command,
      fullOutput: false,
      help: command === 'help',
      json: false,
      keep: false,
      output: null,
      permissionMode: 'low-risk-auto',
      stepsFile: null,
      stepsJson: null,
      toolName: null,
      workspaceRoot: null,
    },
    LocalCliFlagSpecs,
    {
      startIndex,
      label: 'self-iteration local AI CLI argument',
    }
  )
}

function printHelp() {
  console.info('Usage:')
  console.info('  bun scripts/self-iteration/ai-local-cli.mjs workspace-tools list [--json]')
  console.info('  bun scripts/self-iteration/ai-local-cli.mjs workspace-tools call --workspace-root <path> --tool <name> [--args-json <json>|--args-file <path>|--input <path>] [--json]')
  console.info('  bun scripts/self-iteration/ai-local-cli.mjs workspace-tools workflow --workspace-root <path> [--steps-json <json>|--steps-file <path>] [--json]')
  console.info('  bun scripts/self-iteration/ai-local-cli.mjs workspace-tools smoke [--json] [--keep]')
  console.info('  bun scripts/self-iteration/ai-local-cli.mjs workspace-tools stress [--json] [--keep]')
  console.info('')
  console.info('Notes:')
  console.info('  This is the external-AI local protocol. Do not call package.json scripts from agents.')
  console.info('  JSON output is compact by default; add --full-output only when exact raw tool output is required.')
  console.info('  Use the app HTTP gateway only for live internal AI sessions, approvals, aborts, and app ToolRegistry probes.')
}

function readJsonPayload(rootDir, jsonValue, filePath, fallback) {
  if (jsonValue && filePath) {
    throw new Error('Use either inline JSON or file JSON, not both.')
  }
  if (jsonValue) return JSON.parse(jsonValue)
  if (!filePath) return fallback

  const raw =
    filePath === '-'
      ? readFileSync(0, 'utf-8')
      : readFileSync(resolve(rootDir, filePath), 'utf-8')
  return raw.trim() ? JSON.parse(raw) : fallback
}

function requireWorkspaceRoot(options) {
  if (!options.workspaceRoot || !options.workspaceRoot.trim()) {
    throw new Error('--workspace-root is required.')
  }
  return options.workspaceRoot
}

function requireToolName(options) {
  if (!options.toolName || !options.toolName.trim()) {
    throw new Error('--tool is required.')
  }
  return options.toolName
}

function permissionOptions(options) {
  if (!['low-risk-auto', 'full-access'].includes(options.permissionMode)) {
    throw new Error('--permission-mode must be low-risk-auto or full-access.')
  }
  return {
    allowHighRisk: options.allowHighRisk,
    compactOutput: !options.fullOutput,
    permissionMode: options.permissionMode,
  }
}

const LocalCliHandlers = {
  help: async () => ({
    schemaVersion: 1,
    kind: CliKind,
    generatedAt: new Date().toISOString(),
    command: 'help',
  }),

  'workspace-tools:list': async () => buildWorkspaceToolManifest(),

  'workspace-tools:call': async ({ rootDir, options }) =>
    runWorkspaceToolCall(
      requireWorkspaceRoot(options),
      requireToolName(options),
      readJsonPayload(rootDir, options.argsJson, options.argsFile, {}),
      permissionOptions(options)
    ),

  'workspace-tools:workflow': async ({ rootDir, options }) =>
    runWorkspaceToolWorkflow(
      requireWorkspaceRoot(options),
      readJsonPayload(rootDir, options.stepsJson, options.stepsFile, null),
      permissionOptions(options)
    ),

  'workspace-tools:smoke': async ({ options }) => {
    const report = await runWorkspaceToolSmoke()
    await cleanupWorkspaceToolSmoke(report, options)
    return report
  },

  'workspace-tools:stress': async ({ options }) => {
    const report = await runWorkspaceToolStress()
    await cleanupWorkspaceToolStress(report, options)
    return report
  },
}

async function runLocalCli(rootDir, options) {
  const handler = LocalCliHandlers[options.command]
  if (!handler) {
    throw new Error(`Unknown local AI CLI command: ${options.command}`)
  }
  return handler({ rootDir, options })
}

function printTextResult(result) {
  if (result.kind === 'velaros.selfIterationLocalWorkspaceToolManifest') {
    console.info('Local workspace tools:')
    for (const tool of result.tools) {
      console.info(`- ${tool.name}`)
    }
    return
  }

  if (result.kind === 'velaros.selfIterationLocalWorkspaceToolCall') {
    console.info(`workspace tool call: ${result.status}`)
    console.info(`tool: ${result.toolName}`)
    console.info(`workspace: ${result.workspaceRoot}`)
    console.info(`duration: ${result.durationMs}ms`)
    return
  }

  if (result.kind === 'velaros.selfIterationLocalWorkspaceToolWorkflow') {
    console.info(`workspace tool workflow: ${result.status}`)
    console.info(`workspace: ${result.workspaceRoot}`)
    for (const step of result.results) {
      console.info(`  ${step.status} ${step.id} ${step.toolName} ${step.durationMs}ms`)
    }
    return
  }

  if (result.kind === 'velaros.selfIterationWorkspaceToolSmoke') {
    console.info(`workspace tool smoke: ${result.status}`)
    console.info(`workspace: ${result.workspaceRoot}`)
    console.info(
      `tools: ${result.toolCoverage.coveredToolCount}/${result.toolCoverage.manifestToolCount} covered (${result.toolCoverage.toolCallCount} calls)`
    )
    console.info(
      `edit operations: ${result.editOperationSummary.coveredOperationCount}/${result.editOperationSummary.expectedOperationCount} covered`
    )
    if (!result.toolCoverage.missingToolNames.isEmpty) {
      console.info(`missing tools: ${result.toolCoverage.missingToolNames.join(', ')}`)
    }
    if (!result.editOperationSummary.missingOperationTypes.isEmpty) {
      console.info(`missing edit operations: ${result.editOperationSummary.missingOperationTypes.join(', ')}`)
    }
    for (const item of result.results) {
      console.info(`  ${item.status} ${item.name} ${item.durationMs}ms`)
    }
    return
  }

  if (result.kind === 'velaros.selfIterationWorkspaceToolStress') {
    console.info(`workspace tool stress: ${result.status}`)
    console.info(`workspace: ${result.workspaceRoot}`)
    console.info(
      `scenarios: ${result.summary.passedCount}/${result.summary.scenarioCount} passed (${result.summary.expectedFailureCount} expected failures)`
    )
    if (!result.summary.failedScenarioIds.isEmpty) {
      console.info(`failed scenarios: ${result.summary.failedScenarioIds.join(', ')}`)
    }
    for (const item of result.scenarios) {
      console.info(`  ${item.status} ${item.id} ${item.durationMs}ms`)
    }
    return
  }

  console.info(JSON.stringify(result, null, 2))
}

async function main() {
  const rootDir = process.cwd()
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  const result = await runLocalCli(rootDir, options)
  if (options.output) {
    await writeFile(resolve(rootDir, options.output), `${JSON.stringify(result, null, 2)}\n`)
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

export { parseArgs, runLocalCli }
