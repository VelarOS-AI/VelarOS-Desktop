import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { findProjectRoot, loadQualityConfig, writeJsonFile } from '../quality/common.mjs'

const ClientKind = 'velaros.selfIterationTaskClientRun'
const ClientRepairKind = 'velaros.selfIterationTaskClientRepairRun'
const ClientSupervisorLoopKind = 'velaros.selfIterationSupervisorLoopRun'
const ClientExternalSupervisorLoopKind = 'velaros.selfIterationExternalSupervisorLoopRun'
const ClientSupervisorEventsKind = 'velaros.selfIterationTaskClientSupervisorEventsRun'
const ClientToolProbeKind = 'velaros.selfIterationTaskClientToolProbeRun'
const ExternalSupervisorEvaluationKind = 'velaros.selfIterationExternalSupervisorEvaluation'
const ObservationKind = 'velaros.selfIterationSupervisorObservation'
const DecisionKind = 'velaros.selfIterationTaskClientDecision'
const DefaultAppGatewayUrl = 'http://127.0.0.1:8788'
const DefaultStandaloneGatewayUrl = 'http://127.0.0.1:8787'
const TerminalStatuses = new Set(['passed', 'failed', 'blocked', 'needs-input', 'promoted'])
const SupervisorControlActions = new Set([
  'abort-run',
  'append-message',
  'provide-approval',
  'record-supervisor-turn',
  'record-supervisor-evaluation',
  'request-promotion',
  'run-quality',
  'set-execution-profile',
  'set-permission-profile',
  'set-plugin-profile',
])

function toOptional(value) {
  return value ?? undefined
}

function compactUndefinedFields(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined))
}

function parseArgs(argv) {
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help'
  const options = {
    command,
    file: null,
    gateway: 'app',
    url: null,
    workspaceRoot: null,
    taskId: null,
    runId: null,
    sessionId: null,
    latest: false,
    poll: false,
    json: false,
    output: null,
    intervalMs: 1_000,
    maxIntervalMs: 5_000,
    pollTimeoutMs: 600_000,
    requestTimeoutMs: 120_000,
    afterEventCreatedAt: null,
    eventLimit: null,
    runLimit: null,
    message: null,
    toolName: null,
    toolArgsJson: null,
    toolArgsFile: null,
    requestedBy: null,
    decision: null,
    riskLevel: null,
    approvalId: null,
    target: null,
    reason: null,
    commitMessage: null,
    observed: null,
    actionSummary: null,
    reasonSummary: null,
    result: null,
    nextWatch: null,
    turnJson: null,
    turnFile: null,
    suiteIds: [],
    qualityRunId: null,
    qualityPolicy: null,
    qualityMode: 'changed',
    baseRef: null,
    bail: false,
    profile: null,
    profileJson: null,
    profileFile: null,
    executionProfileJson: null,
    executionProfileFile: null,
    pluginProfileJson: null,
    pluginProfileFile: null,
    permissionProfileJson: null,
    permissionProfileFile: null,
    supervisorProfileJson: null,
    supervisorProfileFile: null,
    agentMode: null,
    providerId: null,
    modelId: null,
    teamProfileId: null,
    thinkingDepth: null,
    maxSteps: null,
    runnerTimeoutMs: null,
    enabledPluginIds: [],
    disabledPluginIds: [],
    pluginConfigRefs: [],
    allowInactivePluginSuggestions: null,
    permissionMode: null,
    allowHighRiskTools: null,
    allowDestructiveGit: null,
    allowOutsideWorkspaceWrite: null,
    requireHumanConfirmationFor: [],
    supervisorLoopMode: null,
    maxSupervisorTurns: null,
    stopOnFirstFailure: null,
    appendStrategy: null,
    loopTurnLimit: 3,
    act: false,
    recordTurn: true,
    verifyAfterAction: false,
    recordEvent: true,
    help: command === 'help',
  }

  const startIndex = command === 'help' ? 0 : 1
  for (let index = startIndex; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--file') {
      options.file = argv[++index]
    } else if (arg.startsWith('--file=')) {
      options.file = arg.slice('--file='.length)
    } else if (arg === '--gateway') {
      options.gateway = argv[++index]
    } else if (arg.startsWith('--gateway=')) {
      options.gateway = arg.slice('--gateway='.length)
    } else if (arg === '--url') {
      options.url = argv[++index]
    } else if (arg.startsWith('--url=')) {
      options.url = arg.slice('--url='.length)
    } else if (arg === '--workspace-root') {
      options.workspaceRoot = argv[++index]
    } else if (arg.startsWith('--workspace-root=')) {
      options.workspaceRoot = arg.slice('--workspace-root='.length)
    } else if (arg === '--task-id') {
      options.taskId = argv[++index]
    } else if (arg.startsWith('--task-id=')) {
      options.taskId = arg.slice('--task-id='.length)
    } else if (arg === '--run-id') {
      options.runId = argv[++index]
    } else if (arg.startsWith('--run-id=')) {
      options.runId = arg.slice('--run-id='.length)
    } else if (arg === '--session-id') {
      options.sessionId = argv[++index]
    } else if (arg.startsWith('--session-id=')) {
      options.sessionId = arg.slice('--session-id='.length)
    } else if (arg === '--latest') {
      options.latest = true
    } else if (arg === '--poll') {
      options.poll = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--output') {
      options.output = argv[++index]
    } else if (arg.startsWith('--output=')) {
      options.output = arg.slice('--output='.length)
    } else if (arg === '--interval-ms') {
      options.intervalMs = Number(argv[++index])
    } else if (arg.startsWith('--interval-ms=')) {
      options.intervalMs = Number(arg.slice('--interval-ms='.length))
    } else if (arg === '--max-interval-ms') {
      options.maxIntervalMs = Number(argv[++index])
    } else if (arg.startsWith('--max-interval-ms=')) {
      options.maxIntervalMs = Number(arg.slice('--max-interval-ms='.length))
    } else if (arg === '--poll-timeout-ms') {
      options.pollTimeoutMs = Number(argv[++index])
    } else if (arg.startsWith('--poll-timeout-ms=')) {
      options.pollTimeoutMs = Number(arg.slice('--poll-timeout-ms='.length))
    } else if (arg === '--request-timeout-ms') {
      options.requestTimeoutMs = Number(argv[++index])
    } else if (arg.startsWith('--request-timeout-ms=')) {
      options.requestTimeoutMs = Number(arg.slice('--request-timeout-ms='.length))
    } else if (arg === '--after-event-created-at') {
      options.afterEventCreatedAt = Number(argv[++index])
    } else if (arg.startsWith('--after-event-created-at=')) {
      options.afterEventCreatedAt = Number(arg.slice('--after-event-created-at='.length))
    } else if (arg === '--event-limit') {
      options.eventLimit = Number(argv[++index])
    } else if (arg.startsWith('--event-limit=')) {
      options.eventLimit = Number(arg.slice('--event-limit='.length))
    } else if (arg === '--run-limit') {
      options.runLimit = Number(argv[++index])
    } else if (arg.startsWith('--run-limit=')) {
      options.runLimit = Number(arg.slice('--run-limit='.length))
    } else if (arg === '--message') {
      options.message = argv[++index]
    } else if (arg.startsWith('--message=')) {
      options.message = arg.slice('--message='.length)
    } else if (arg === '--tool' || arg === '--tool-name') {
      options.toolName = argv[++index]
    } else if (arg.startsWith('--tool=')) {
      options.toolName = arg.slice('--tool='.length)
    } else if (arg.startsWith('--tool-name=')) {
      options.toolName = arg.slice('--tool-name='.length)
    } else if (arg === '--args-json') {
      options.toolArgsJson = argv[++index]
    } else if (arg.startsWith('--args-json=')) {
      options.toolArgsJson = arg.slice('--args-json='.length)
    } else if (arg === '--args-file') {
      options.toolArgsFile = argv[++index]
    } else if (arg.startsWith('--args-file=')) {
      options.toolArgsFile = arg.slice('--args-file='.length)
    } else if (arg === '--requested-by') {
      options.requestedBy = argv[++index]
    } else if (arg.startsWith('--requested-by=')) {
      options.requestedBy = arg.slice('--requested-by='.length)
    } else if (arg === '--decision') {
      options.decision = argv[++index]
    } else if (arg.startsWith('--decision=')) {
      options.decision = arg.slice('--decision='.length)
    } else if (arg === '--risk-level') {
      options.riskLevel = argv[++index]
    } else if (arg.startsWith('--risk-level=')) {
      options.riskLevel = arg.slice('--risk-level='.length)
    } else if (arg === '--approval-id') {
      options.approvalId = argv[++index]
    } else if (arg.startsWith('--approval-id=')) {
      options.approvalId = arg.slice('--approval-id='.length)
    } else if (arg === '--target') {
      options.target = argv[++index]
    } else if (arg.startsWith('--target=')) {
      options.target = arg.slice('--target='.length)
    } else if (arg === '--reason') {
      options.reason = argv[++index]
    } else if (arg.startsWith('--reason=')) {
      options.reason = arg.slice('--reason='.length)
    } else if (arg === '--commit-message') {
      options.commitMessage = argv[++index]
    } else if (arg.startsWith('--commit-message=')) {
      options.commitMessage = arg.slice('--commit-message='.length)
    } else if (arg === '--observed') {
      options.observed = argv[++index]
    } else if (arg.startsWith('--observed=')) {
      options.observed = arg.slice('--observed='.length)
    } else if (arg === '--action-summary') {
      options.actionSummary = argv[++index]
    } else if (arg.startsWith('--action-summary=')) {
      options.actionSummary = arg.slice('--action-summary='.length)
    } else if (arg === '--reason-summary') {
      options.reasonSummary = argv[++index]
    } else if (arg.startsWith('--reason-summary=')) {
      options.reasonSummary = arg.slice('--reason-summary='.length)
    } else if (arg === '--result') {
      options.result = argv[++index]
    } else if (arg.startsWith('--result=')) {
      options.result = arg.slice('--result='.length)
    } else if (arg === '--next-watch') {
      options.nextWatch = argv[++index]
    } else if (arg.startsWith('--next-watch=')) {
      options.nextWatch = arg.slice('--next-watch='.length)
    } else if (arg === '--turn-json') {
      options.turnJson = argv[++index]
    } else if (arg.startsWith('--turn-json=')) {
      options.turnJson = arg.slice('--turn-json='.length)
    } else if (arg === '--turn-file') {
      options.turnFile = argv[++index]
    } else if (arg.startsWith('--turn-file=')) {
      options.turnFile = arg.slice('--turn-file='.length)
    } else if (arg === '--suite') {
      options.suiteIds.push(argv[++index])
    } else if (arg.startsWith('--suite=')) {
      options.suiteIds.push(arg.slice('--suite='.length))
    } else if (arg === '--quality-run-id') {
      options.qualityRunId = argv[++index]
    } else if (arg.startsWith('--quality-run-id=')) {
      options.qualityRunId = arg.slice('--quality-run-id='.length)
    } else if (arg === '--quality-policy') {
      options.qualityPolicy = argv[++index]
    } else if (arg.startsWith('--quality-policy=')) {
      options.qualityPolicy = arg.slice('--quality-policy='.length)
    } else if (arg === '--all') {
      options.qualityMode = 'all'
    } else if (arg === '--changed') {
      options.qualityMode = 'changed'
    } else if (arg === '--base') {
      options.baseRef = argv[++index]
    } else if (arg.startsWith('--base=')) {
      options.baseRef = arg.slice('--base='.length)
    } else if (arg === '--bail') {
      options.bail = true
    } else if (arg === '--profile-json') {
      options.profileJson = argv[++index]
    } else if (arg.startsWith('--profile-json=')) {
      options.profileJson = arg.slice('--profile-json='.length)
    } else if (arg === '--profile-file') {
      options.profileFile = argv[++index]
    } else if (arg.startsWith('--profile-file=')) {
      options.profileFile = arg.slice('--profile-file='.length)
    } else if (arg === '--execution-profile-json') {
      options.executionProfileJson = argv[++index]
    } else if (arg.startsWith('--execution-profile-json=')) {
      options.executionProfileJson = arg.slice('--execution-profile-json='.length)
    } else if (arg === '--execution-profile-file') {
      options.executionProfileFile = argv[++index]
    } else if (arg.startsWith('--execution-profile-file=')) {
      options.executionProfileFile = arg.slice('--execution-profile-file='.length)
    } else if (arg === '--plugin-profile-json') {
      options.pluginProfileJson = argv[++index]
    } else if (arg.startsWith('--plugin-profile-json=')) {
      options.pluginProfileJson = arg.slice('--plugin-profile-json='.length)
    } else if (arg === '--plugin-profile-file') {
      options.pluginProfileFile = argv[++index]
    } else if (arg.startsWith('--plugin-profile-file=')) {
      options.pluginProfileFile = arg.slice('--plugin-profile-file='.length)
    } else if (arg === '--permission-profile-json') {
      options.permissionProfileJson = argv[++index]
    } else if (arg.startsWith('--permission-profile-json=')) {
      options.permissionProfileJson = arg.slice('--permission-profile-json='.length)
    } else if (arg === '--permission-profile-file') {
      options.permissionProfileFile = argv[++index]
    } else if (arg.startsWith('--permission-profile-file=')) {
      options.permissionProfileFile = arg.slice('--permission-profile-file='.length)
    } else if (arg === '--supervisor-profile-json') {
      options.supervisorProfileJson = argv[++index]
    } else if (arg.startsWith('--supervisor-profile-json=')) {
      options.supervisorProfileJson = arg.slice('--supervisor-profile-json='.length)
    } else if (arg === '--supervisor-profile-file') {
      options.supervisorProfileFile = argv[++index]
    } else if (arg.startsWith('--supervisor-profile-file=')) {
      options.supervisorProfileFile = arg.slice('--supervisor-profile-file='.length)
    } else if (arg === '--agent-mode') {
      options.agentMode = argv[++index]
    } else if (arg.startsWith('--agent-mode=')) {
      options.agentMode = arg.slice('--agent-mode='.length)
    } else if (arg === '--provider') {
      options.providerId = argv[++index]
    } else if (arg.startsWith('--provider=')) {
      options.providerId = arg.slice('--provider='.length)
    } else if (arg === '--model') {
      options.modelId = argv[++index]
    } else if (arg.startsWith('--model=')) {
      options.modelId = arg.slice('--model='.length)
    } else if (arg === '--team-profile') {
      options.teamProfileId = argv[++index]
    } else if (arg.startsWith('--team-profile=')) {
      options.teamProfileId = arg.slice('--team-profile='.length)
    } else if (arg === '--thinking-depth') {
      options.thinkingDepth = argv[++index]
    } else if (arg.startsWith('--thinking-depth=')) {
      options.thinkingDepth = arg.slice('--thinking-depth='.length)
    } else if (arg === '--max-steps') {
      options.maxSteps = Number(argv[++index])
    } else if (arg.startsWith('--max-steps=')) {
      options.maxSteps = Number(arg.slice('--max-steps='.length))
    } else if (arg === '--runner-timeout-ms') {
      options.runnerTimeoutMs = Number(argv[++index])
    } else if (arg.startsWith('--runner-timeout-ms=')) {
      options.runnerTimeoutMs = Number(arg.slice('--runner-timeout-ms='.length))
    } else if (arg === '--enable-plugin') {
      options.enabledPluginIds.push(argv[++index])
    } else if (arg.startsWith('--enable-plugin=')) {
      options.enabledPluginIds.push(arg.slice('--enable-plugin='.length))
    } else if (arg === '--disable-plugin') {
      options.disabledPluginIds.push(argv[++index])
    } else if (arg.startsWith('--disable-plugin=')) {
      options.disabledPluginIds.push(arg.slice('--disable-plugin='.length))
    } else if (arg === '--plugin-config') {
      options.pluginConfigRefs.push(argv[++index])
    } else if (arg.startsWith('--plugin-config=')) {
      options.pluginConfigRefs.push(arg.slice('--plugin-config='.length))
    } else if (arg === '--allow-inactive-plugin-suggestions') {
      options.allowInactivePluginSuggestions = true
    } else if (arg === '--no-inactive-plugin-suggestions') {
      options.allowInactivePluginSuggestions = false
    } else if (arg === '--permission-mode') {
      options.permissionMode = argv[++index]
    } else if (arg.startsWith('--permission-mode=')) {
      options.permissionMode = arg.slice('--permission-mode='.length)
    } else if (arg === '--allow-high-risk-tools') {
      options.allowHighRiskTools = true
    } else if (arg === '--allow-high-risk') {
      options.allowHighRiskTools = true
    } else if (arg === '--allow-destructive-git') {
      options.allowDestructiveGit = true
    } else if (arg === '--allow-outside-workspace-write') {
      options.allowOutsideWorkspaceWrite = true
    } else if (arg === '--require-human-confirmation-for') {
      options.requireHumanConfirmationFor.push(argv[++index])
    } else if (arg.startsWith('--require-human-confirmation-for=')) {
      options.requireHumanConfirmationFor.push(
        arg.slice('--require-human-confirmation-for='.length)
      )
    } else if (arg === '--supervisor-loop-mode') {
      options.supervisorLoopMode = argv[++index]
    } else if (arg.startsWith('--supervisor-loop-mode=')) {
      options.supervisorLoopMode = arg.slice('--supervisor-loop-mode='.length)
    } else if (arg === '--max-supervisor-turns') {
      options.maxSupervisorTurns = Number(argv[++index])
    } else if (arg.startsWith('--max-supervisor-turns=')) {
      options.maxSupervisorTurns = Number(arg.slice('--max-supervisor-turns='.length))
    } else if (arg === '--stop-on-first-failure') {
      options.stopOnFirstFailure = true
    } else if (arg === '--append-strategy') {
      options.appendStrategy = argv[++index]
    } else if (arg.startsWith('--append-strategy=')) {
      options.appendStrategy = arg.slice('--append-strategy='.length)
    } else if (arg === '--act') {
      options.act = true
    } else if (arg === '--no-record') {
      options.recordTurn = false
      options.recordEvent = false
    } else if (arg === '--verify-after-action') {
      options.verifyAfterAction = true
    } else if (arg === '--loop-turn-limit') {
      options.loopTurnLimit = Number(argv[++index])
    } else if (arg.startsWith('--loop-turn-limit=')) {
      options.loopTurnLimit = Number(arg.slice('--loop-turn-limit='.length))
    } else {
      throw new Error(`Unknown self-iteration task-client argument: ${arg}`)
    }
  }

  if (!['app', 'standalone'].includes(options.gateway)) {
    throw new Error('--gateway must be app or standalone.')
  }

  for (const key of ['intervalMs', 'maxIntervalMs', 'pollTimeoutMs', 'requestTimeoutMs']) {
    if (!Number.isFinite(options[key]) || options[key] <= 0) {
      throw new Error(`--${key.replaceAll(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)} must be a positive number.`)
    }
  }

  if (
    options.afterEventCreatedAt !== null &&
    (!Number.isFinite(options.afterEventCreatedAt) || options.afterEventCreatedAt < 0)
  ) {
    throw new Error('--after-event-created-at must be a non-negative number.')
  }
  for (const key of ['eventLimit', 'runLimit']) {
    if (options[key] !== null && (!Number.isFinite(options[key]) || options[key] <= 0)) {
      throw new Error(`--${key.replaceAll(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)} must be a positive number.`)
    }
  }
  for (const key of ['maxSteps', 'runnerTimeoutMs', 'maxSupervisorTurns', 'loopTurnLimit']) {
    if (options[key] !== null && (!Number.isFinite(options[key]) || options[key] <= 0)) {
      throw new Error(`--${key.replaceAll(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)} must be a positive number.`)
    }
  }

  return options
}

function printHelp() {
  console.info('Usage:')
  console.info('  node scripts/self-iteration/task-client.mjs submit --file <request.json> [--url <app-url>] [--poll] [--json]')
  console.info('    profile flags: [--agent-mode solo|team] [--provider <id>] [--model <id>] [--max-steps <n>] [--enable-plugin <id>] [--permission-mode low-risk-auto|full-access]')
  console.info('  node scripts/self-iteration/task-client.mjs status --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs watch --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs observe --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs supervisor-events --workspace-root <path> [--task-id <id>|--latest] [--event-limit <n>] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs append-message --workspace-root <path> --task-id <id> --message <text> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs probe-tool --workspace-root <path> --task-id <id> --tool <tool-name> [--args-json <json>|--args-file <path>] [--enable-plugin <id>] [--permission-mode full-access --allow-high-risk] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs provide-approval --workspace-root <path> --task-id <id> --decision approved|denied [--risk-level low|high] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs record-supervisor-turn --workspace-root <path> --task-id <id> --observed <text> --decision <text> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs run-quality --workspace-root <path> --task-id <id> [--suite <id>] [--quality-policy changed|focused|full] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs promote-or-handoff --workspace-root <path> --task-id <id> --decision promote|handoff|reject [--commit-message <text>] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs set-execution-profile --workspace-root <path> --task-id <id> --profile-json <json> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs set-permission-profile --workspace-root <path> --task-id <id> --profile-json <json> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs set-plugin-profile --workspace-root <path> --task-id <id> --profile-json <json> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs repair --workspace-root <path> [--task-id <id>|--latest] [--poll] [--json]')
  console.info('    repair also accepts the same profile flags to override the next repair task only.')
  console.info('  node scripts/self-iteration/task-client.mjs supervise --workspace-root <path> [--task-id <id>|--latest] [--act] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs supervise-loop --workspace-root <path> [--task-id <id>|--latest] [--act] [--verify-after-action] [--loop-turn-limit <n>] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs health [--url <gateway-url>] [--json]')
  console.info('')
  console.info('Defaults:')
  console.info(`  --gateway app        Uses the VelarOS app-local gateway at ${DefaultAppGatewayUrl}.`)
  console.info(`  --gateway standalone Uses the standalone artifact gateway at ${DefaultStandaloneGatewayUrl}.`)
}

function resolveGatewayUrl(options) {
  if (options.url) return options.url.replace(/\/+$/, '')
  if (options.gateway === 'standalone') {
    return (process.env.VELAROS_SELF_ITERATION_TASK_GATEWAY_URL ?? DefaultStandaloneGatewayUrl).replace(/\/+$/, '')
  }
  return (process.env.VELAROS_SELF_ITERATION_APP_GATEWAY_URL ?? DefaultAppGatewayUrl).replace(/\/+$/, '')
}

function readJsonInput(rootDir, filePath) {
  if (!filePath) {
    throw new Error('--file is required.')
  }

  return JSON.parse(readFileSync(resolve(rootDir, filePath), 'utf-8'))
}

function readOptionalJsonInput(rootDir, jsonValue, filePath) {
  if (jsonValue) return JSON.parse(jsonValue)
  if (filePath) return readJsonInput(rootDir, filePath)
  return null
}

function uniqueNonEmptyStrings(values) {
  return [...new Set((values ?? []).filter((value) => typeof value === 'string' && value.trim()))]
}

function objectOrNull(value, label) {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return value
}

function buildProfileOverrides(rootDir, options) {
  const executionProfile = objectOrNull(
    options.executionProfile ??
      readOptionalJsonInput(rootDir, options.executionProfileJson, options.executionProfileFile),
    'executionProfile'
  )
  const pluginProfile = objectOrNull(
    options.pluginProfile ??
      readOptionalJsonInput(rootDir, options.pluginProfileJson, options.pluginProfileFile),
    'pluginProfile'
  )
  const permissionProfile = objectOrNull(
    options.permissionProfile ??
      readOptionalJsonInput(rootDir, options.permissionProfileJson, options.permissionProfileFile),
    'permissionProfile'
  )
  const supervisorProfile = objectOrNull(
    options.supervisorProfile ??
      readOptionalJsonInput(rootDir, options.supervisorProfileJson, options.supervisorProfileFile),
    'supervisorProfile'
  )

  const executionOverlay = { ...(executionProfile ?? {}) }
  if (options.agentMode) executionOverlay.agentMode = options.agentMode
  if (options.providerId) executionOverlay.providerId = options.providerId
  if (options.modelId) executionOverlay.modelId = options.modelId
  if (options.teamProfileId) executionOverlay.teamProfileId = options.teamProfileId
  if (options.thinkingDepth) executionOverlay.thinkingDepth = options.thinkingDepth
  if (options.maxSteps !== null) executionOverlay.maxSteps = Math.round(options.maxSteps)
  if (options.runnerTimeoutMs !== null) {
    executionOverlay.timeoutMs = Math.round(options.runnerTimeoutMs)
  }

  const pluginOverlay = { ...(pluginProfile ?? {}) }
  if (options.enabledPluginIds.length > 0) {
    pluginOverlay.enabledPluginIds = uniqueNonEmptyStrings(options.enabledPluginIds)
  }
  if (options.disabledPluginIds.length > 0) {
    pluginOverlay.disabledPluginIds = uniqueNonEmptyStrings(options.disabledPluginIds)
  }
  if (options.pluginConfigRefs.length > 0) {
    pluginOverlay.pluginConfigRefs = uniqueNonEmptyStrings(options.pluginConfigRefs)
  }
  if (options.allowInactivePluginSuggestions !== null) {
    pluginOverlay.allowInactivePluginSuggestions = options.allowInactivePluginSuggestions
  }

  const permissionOverlay = { ...(permissionProfile ?? {}) }
  if (options.permissionMode) permissionOverlay.approvalMode = options.permissionMode
  if (options.allowHighRiskTools !== null) {
    permissionOverlay.allowHighRiskTools = options.allowHighRiskTools
  }
  if (options.allowDestructiveGit !== null) {
    permissionOverlay.allowDestructiveGit = options.allowDestructiveGit
  }
  if (options.allowOutsideWorkspaceWrite !== null) {
    permissionOverlay.allowOutsideWorkspaceWrite = options.allowOutsideWorkspaceWrite
  }
  if (options.requireHumanConfirmationFor.length > 0) {
    permissionOverlay.requireHumanConfirmationFor = uniqueNonEmptyStrings(
      options.requireHumanConfirmationFor
    )
  }

  const supervisorOverlay = { ...(supervisorProfile ?? {}) }
  if (options.supervisorLoopMode) supervisorOverlay.loopMode = options.supervisorLoopMode
  if (options.maxSupervisorTurns !== null) {
    supervisorOverlay.maxSupervisorTurns = Math.round(options.maxSupervisorTurns)
  }
  if (options.stopOnFirstFailure !== null) {
    supervisorOverlay.stopOnFirstFailure = options.stopOnFirstFailure
  }
  if (options.appendStrategy) supervisorOverlay.appendStrategy = options.appendStrategy

  const overrides = {}
  if (Object.keys(executionOverlay).length > 0) overrides.executionProfile = executionOverlay
  if (Object.keys(pluginOverlay).length > 0) overrides.pluginProfile = pluginOverlay
  if (Object.keys(permissionOverlay).length > 0) {
    overrides.permissionProfile = permissionOverlay
  }
  if (Object.keys(supervisorOverlay).length > 0) {
    overrides.supervisorProfile = supervisorOverlay
  }
  return overrides
}

function mergeProfileOverridesIntoRequest(request, profileOverrides) {
  const nextRequest = { ...request }
  if (profileOverrides.executionProfile) {
    const executionProfile = {
      ...(request.executionProfile ?? {}),
      ...profileOverrides.executionProfile,
    }
    if (!executionProfile.agentMode) {
      executionProfile.agentMode = 'solo'
    }
    nextRequest.executionProfile = executionProfile
  }
  if (profileOverrides.pluginProfile) {
    nextRequest.pluginProfile = {
      ...(request.pluginProfile ?? {}),
      ...profileOverrides.pluginProfile,
    }
  }
  if (profileOverrides.permissionProfile) {
    const permissionProfile = {
      ...(request.permissionProfile ?? {}),
      ...profileOverrides.permissionProfile,
    }
    if (!permissionProfile.approvalMode) {
      permissionProfile.approvalMode = 'low-risk-auto'
    }
    nextRequest.permissionProfile = permissionProfile
  }
  if (profileOverrides.supervisorProfile) {
    const supervisorProfile = {
      ...(request.supervisorProfile ?? {}),
      ...profileOverrides.supervisorProfile,
    }
    if (!supervisorProfile.loopMode) {
      supervisorProfile.loopMode = 'observe-only'
    }
    nextRequest.supervisorProfile = supervisorProfile
  }
  return nextRequest
}

function applyTaskRequestOverrides(rootDir, options, input) {
  const profileOverrides = buildProfileOverrides(rootDir, options)
  if (Object.keys(profileOverrides).length === 0) return input

  if (input?.request && typeof input.request === 'object' && !Array.isArray(input.request)) {
    return {
      ...input,
      request: mergeProfileOverridesIntoRequest(input.request, profileOverrides),
    }
  }

  return mergeProfileOverridesIntoRequest(input, profileOverrides)
}

function readProfileInput(rootDir, options, commandLabel) {
  if (options.profile && typeof options.profile === 'object') {
    return options.profile
  }
  if (options.profileJson) {
    return JSON.parse(options.profileJson)
  }
  if (options.profileFile) {
    return readJsonInput(rootDir, options.profileFile)
  }
  const profileKeyByCommand = {
    'set-execution-profile': 'executionProfile',
    'set-permission-profile': 'permissionProfile',
    'set-plugin-profile': 'pluginProfile',
  }
  const profileKey = profileKeyByCommand[commandLabel]
  const profileFromFlags = profileKey ? buildProfileOverrides(rootDir, options)[profileKey] : null
  if (profileFromFlags) {
    return profileFromFlags
  }
  throw new Error(`--profile-json or --profile-file is required for ${commandLabel}.`)
}

function readToolProbeArgs(rootDir, options) {
  if (options.toolArgsJson) {
    return objectOrNull(JSON.parse(options.toolArgsJson), 'args') ?? {}
  }
  if (options.toolArgsFile) {
    return objectOrNull(readJsonInput(rootDir, options.toolArgsFile), 'args') ?? {}
  }
  return {}
}

function readSupervisorTurnInput(rootDir, options) {
  if (options.turnJson) {
    return JSON.parse(options.turnJson)
  }
  if (options.turnFile) {
    return readJsonInput(rootDir, options.turnFile)
  }
  return {}
}

async function readHttpJson(url, options = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000)

  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: options.body
        ? {
            'content-type': 'application/json',
          }
        : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })
    const text = await response.text()
    const payload = text.trim() ? JSON.parse(text) : null
    if (!response.ok) {
      const message = payload?.error?.message ?? `HTTP ${response.status}`
      const error = new Error(message)
      error.statusCode = response.status
      error.payload = payload
      throw error
    }
    return payload
  } finally {
    clearTimeout(timeout)
  }
}

function taskRequestFromInput(input) {
  return input?.request && typeof input.request === 'object' ? input.request : input
}

function buildStatusUrl(gatewayUrl, options, taskId, workspaceRoot) {
  const pathname = taskId ? `/tasks/${encodeURIComponent(taskId)}` : '/tasks/latest'
  const url = new URL(pathname, `${gatewayUrl}/`)
  if (options.gateway === 'app') {
    const root = workspaceRoot ?? options.workspaceRoot
    if (!root) {
      throw new Error('--workspace-root is required for app gateway status reads.')
    }
    url.searchParams.set('workspaceRoot', root)
  }
  return url.toString()
}

function uniqueEvidence(values) {
  return [...new Set([...(values ?? []), 'diff', 'tests', 'quality-report'])]
}

function profileFromSupervisorControls(supervisorControls, action) {
  return latestProfileControl(supervisorControls, action)?.profile ?? null
}

function latestProfileControl(supervisorControls, action) {
  let selected = null
  for (const control of supervisorControls ?? []) {
    if (control?.action !== action) continue
    const profile = control.payload?.profile
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) continue
    const createdAt = Number.isFinite(control.createdAt) ? control.createdAt : -1
    if (!selected || createdAt >= selected.createdAt) {
      selected = {
        createdAt,
        profile,
        eventId: control.eventId ?? control.id ?? null,
        action,
        delivery: control.payload?.delivery ?? null,
        requestedBy: control.requestedBy ?? control.payload?.requestedBy ?? null,
        appliesTo: control.payload?.appliesTo ?? 'next-repair-task',
        effectiveScope: control.payload?.effectiveScope ?? 'next-dispatched-internal-run',
        hotUpdateSupported: control.payload?.hotUpdateSupported === true,
        runtimeDeliverySkippedReason: control.payload?.runtimeDeliverySkippedReason ?? null,
      }
    }
  }
  return selected
}

function supervisorProfileOverrides(supervisorControls) {
  const executionProfile = profileFromSupervisorControls(
    supervisorControls,
    'set-execution-profile'
  )
  const pluginProfile = profileFromSupervisorControls(supervisorControls, 'set-plugin-profile')
  const permissionProfile = profileFromSupervisorControls(
    supervisorControls,
    'set-permission-profile'
  )

  return compactUndefinedFields({
    executionProfile: toOptional(executionProfile),
    pluginProfile: toOptional(pluginProfile),
    permissionProfile: toOptional(permissionProfile),
  })
}

function supervisorProfileControlSummary(supervisorControls) {
  return [
    ['executionProfile', 'set-execution-profile'],
    ['pluginProfile', 'set-plugin-profile'],
    ['permissionProfile', 'set-permission-profile'],
  ]
    .map(([profileKey, action]) => {
      const control = latestProfileControl(supervisorControls, action)
      if (!control) return null

      return {
        profileKey,
        action: control.action,
        createdAt: control.createdAt,
        eventId: control.eventId,
        requestedBy: control.requestedBy,
        delivery: control.delivery,
        appliesTo: control.appliesTo,
        effectiveScope: control.effectiveScope,
        hotUpdateSupported: control.hotUpdateSupported,
        runtimeDeliverySkippedReason: control.runtimeDeliverySkippedReason,
        profile: control.profile,
      }
    })
    .filter(Boolean)
}

function countSupervisorTurns(supervisorControls) {
  return (supervisorControls ?? []).filter(
    (control) => control?.action === 'record-supervisor-turn'
  ).length
}

function normalizePositiveInteger(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 1 ? Math.round(parsed) : null
}

function resolveSupervisorLoopPolicy(status, supervisorControls = []) {
  const profile =
    status.request?.supervisorProfile ?? status.result?.request?.supervisorProfile ?? {}
  const turnCount = countSupervisorTurns(supervisorControls)
  const maxSupervisorTurns = normalizePositiveInteger(profile.maxSupervisorTurns)
  const budgetExhausted = maxSupervisorTurns !== null && turnCount >= maxSupervisorTurns
  const loopMode =
    typeof profile.loopMode === 'string' ? profile.loopMode : 'observe-only'
  const appendStrategy =
    typeof profile.appendStrategy === 'string' ? profile.appendStrategy : 'none'
  const stopOnFirstFailure = profile.stopOnFirstFailure === true

  return {
    loopMode,
    maxSupervisorTurns,
    supervisorTurnCount: turnCount,
    remainingSupervisorTurns:
      maxSupervisorTurns === null ? null : Math.max(0, maxSupervisorTurns - turnCount),
    budgetExhausted,
    stopOnFirstFailure,
    appendStrategy,
    autoRepairAllowed:
      loopMode !== 'observe-only' && !stopOnFirstFailure && !budgetExhausted,
    stopReason: budgetExhausted ? 'max-supervisor-turns-exhausted' : null,
  }
}

function createRepairRequest(status, evaluation, supervisorControls = []) {
  const original = status.request
  const profiles = compactUndefinedFields({
    executionProfile: toOptional(original.executionProfile),
    pluginProfile: toOptional(original.pluginProfile),
    permissionProfile: toOptional(original.permissionProfile),
    supervisorProfile: toOptional(original.supervisorProfile),
    ...supervisorProfileOverrides(supervisorControls),
  })

  return {
    objective: [
      `Repair self-iteration task ${status.taskId}: ${evaluation.summary}`,
      `Original objective: ${original.objective}`,
      `Primary category: ${evaluation.primaryCategory}`,
    ].join('\n\n'),
    mode: 'repair',
    workspaceRoot: original.workspaceRoot,
    targetBranch: original.targetBranch,
    maxRounds: Math.max(1, original.maxRounds ?? 1),
    qualityPolicy: original.qualityPolicy,
    allowPromotion: original.allowPromotion,
    requiredEvidence: uniqueEvidence(original.requiredEvidence),
    ...profiles,
  }
}

function isTerminalStatus(status) {
  return TerminalStatuses.has(status?.status ?? status?.result?.status)
}

function resolveSuggestedSupervisorAction(input) {
  if (input.recommendedAction === 'stop-budget-exhausted') {
    return 'record-supervisor-turn'
  }
  if (
    input.loopPolicy.appendStrategy === 'on-blocker' &&
    (input.recommendedAction === 'provide-input' ||
      input.recommendedAction === 'inspect-blocker')
  ) {
    return 'append-message'
  }
  if (
    input.loopPolicy.appendStrategy === 'on-quality-failure' &&
    (input.outcome === 'needs-repair' || input.resultStatus === 'failed')
  ) {
    return 'append-message'
  }
  if (
    input.loopPolicy.appendStrategy === 'on-drift' &&
    ['implementation-failure', 'prompt-issue'].includes(input.primaryCategory)
  ) {
    return 'append-message'
  }
  if (input.recommendedAction === 'repair') {
    return input.loopPolicy.autoRepairAllowed ? 'repair-task' : 'external-review'
  }
  return 'observe'
}

function buildDecision(status, supervisorControls = []) {
  const evaluation = status.evaluation ?? status.result?.evaluation
  const resultStatus = status.status ?? status.result?.status ?? 'unknown'
  const outcome = evaluation?.outcome ?? 'unknown'
  const primaryCategory = evaluation?.primaryCategory ?? 'unknown'
  const loopPolicy = resolveSupervisorLoopPolicy(status, supervisorControls)
  const profileControlSummary = supervisorProfileControlSummary(supervisorControls)
  let recommendedAction = 'poll'
  let terminal = false
  let repairRequest = null
  let policyStopReason = null

  if (resultStatus === 'passed' || outcome === 'passed') {
    recommendedAction = 'stop-passed'
    terminal = true
  } else if (resultStatus === 'needs-input') {
    recommendedAction = 'provide-input'
    terminal = true
  } else if (outcome === 'needs-repair' || resultStatus === 'failed') {
    const repairEvaluation = evaluation ?? {
      primaryCategory: 'unknown',
      summary: `Task ${status.taskId} failed without a structured evaluation.`,
    }
    if (loopPolicy.budgetExhausted) {
      recommendedAction = 'stop-budget-exhausted'
      policyStopReason = loopPolicy.stopReason
    } else {
      recommendedAction = 'repair'
      repairRequest = createRepairRequest(status, repairEvaluation, supervisorControls)
    }
    terminal = true
  } else if (outcome === 'blocked' || resultStatus === 'blocked') {
    recommendedAction = 'inspect-blocker'
    terminal = true
  } else if (isTerminalStatus(status)) {
    recommendedAction = 'inspect-result'
    terminal = true
  }

  return {
    schemaVersion: 1,
    kind: DecisionKind,
    generatedAt: new Date().toISOString(),
    taskId: status.taskId,
    resultStatus,
    outcome,
    primaryCategory,
    confidence: evaluation?.confidence ?? 'low',
    terminal,
    recommendedAction,
    loopPolicy: {
      ...loopPolicy,
      stopReason: policyStopReason ?? loopPolicy.stopReason,
    },
    profileControls: profileControlSummary,
    nextRepairProfileOverrides: supervisorProfileOverrides(supervisorControls),
    suggestedSupervisorAction: resolveSuggestedSupervisorAction({
      recommendedAction,
      loopPolicy,
      outcome,
      resultStatus,
      primaryCategory,
    }),
    summary: evaluation?.summary ?? `Task ${status.taskId} is not settled yet.`,
    nextActions:
      policyStopReason === 'max-supervisor-turns-exhausted'
        ? [
            'Supervisor turn budget is exhausted; record a human/external review before submitting another repair.',
          ]
        : status.nextActions ?? status.result?.nextActions ?? [],
    repairRequest,
    handoff:
      repairRequest === null
        ? null
        : {
            gateway: 'app',
            method: 'POST',
            path: '/tasks/execute',
            request: repairRequest,
          },
  }
}

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms)
  })
}

async function readTaskStatus(gatewayUrl, options, taskId, workspaceRoot) {
  const payload = await readHttpJson(buildStatusUrl(gatewayUrl, options, taskId, workspaceRoot), {
    timeoutMs: options.requestTimeoutMs,
  })
  return payload.status ?? payload
}

async function waitForTaskStatus(gatewayUrl, options, taskId, workspaceRoot) {
  const startedAt = Date.now()
  let attempts = 0
  let intervalMs = options.intervalMs
  let lastError = null

  while (Date.now() - startedAt <= options.pollTimeoutMs) {
    attempts += 1
    try {
      const status = await readTaskStatus(gatewayUrl, options, taskId, workspaceRoot)
      const decision = buildDecision(status)
      if (decision.terminal) {
        return {
          status,
          decision,
          poll: {
            attempts,
            startedAt: new Date(startedAt).toISOString(),
            completedAt: new Date().toISOString(),
            timedOut: false,
            lastError: null,
          },
        }
      }
      lastError = null
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }

    await sleep(intervalMs)
    intervalMs = Math.min(options.maxIntervalMs, Math.ceil(intervalMs * 1.5))
  }

  throw new Error(
    [
      `Timed out waiting for self-iteration task status after ${options.pollTimeoutMs}ms.`,
      lastError ? `Last error: ${lastError}` : null,
    ]
      .filter(Boolean)
      .join('\n')
  )
}

async function submitTaskPayload(gatewayUrl, options, input, rootDir = findProjectRoot()) {
  const effectiveInput = applyTaskRequestOverrides(rootDir, options, input)
  const request = taskRequestFromInput(effectiveInput)
  const submitPath = options.gateway === 'standalone' ? '/tasks/run' : '/tasks/execute'
  const submit = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: effectiveInput,
    timeoutMs: options.requestTimeoutMs,
  })
  const status = submit.status ?? null
  const taskId = status?.taskId ?? submit.result?.taskId ?? options.taskId
  const workspaceRoot = options.workspaceRoot ?? status?.request?.workspaceRoot ?? request.workspaceRoot
  const observed =
    options.poll && taskId
      ? await waitForTaskStatus(gatewayUrl, options, taskId, workspaceRoot)
      : {
          status,
          decision: status ? buildDecision(status) : null,
          poll: null,
        }

  return {
    request,
    submit,
    status: observed.status,
    decision: observed.decision,
    poll: observed.poll,
    submitPath,
  }
}

async function submitTask(rootDir, gatewayUrl, options) {
  const input = readJsonInput(rootDir, options.file)
  const submitted = await submitTaskPayload(gatewayUrl, options, input, rootDir)

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: submitted.submitPath,
    },
    request: submitted.request,
    submit: submitted.submit,
    status: submitted.status,
    decision: submitted.decision,
    poll: submitted.poll,
  }
}

async function statusTask(gatewayUrl, options, wait) {
  const taskId = options.latest ? null : options.taskId
  const observed = wait
    ? await waitForTaskStatus(gatewayUrl, options, taskId, options.workspaceRoot)
    : {
        status: await readTaskStatus(gatewayUrl, options, taskId, options.workspaceRoot),
        poll: null,
      }
  const decision = observed.decision ?? buildDecision(observed.status)
  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: null,
    },
    request: observed.status.request,
    submit: null,
    status: observed.status,
    decision,
    poll: observed.poll,
  }
}

async function repairTask(gatewayUrl, options, rootDir = findProjectRoot()) {
  const source = await statusTask(gatewayUrl, options, false)
  const supervisorContext = await readSupervisorControlsForStatus(gatewayUrl, options, source.status)
  const decision = buildDecision(source.status, supervisorContext.supervisorControls)
  const repairRequest = decision?.repairRequest
  if (!repairRequest) {
    throw new Error(
      `Current task decision is "${decision?.recommendedAction ?? 'unknown'}"; no repairRequest is available.`
    )
  }

  const effectiveRepairRequest = applyTaskRequestOverrides(rootDir, options, repairRequest)
  const repair = await submitTaskPayload(gatewayUrl, options, effectiveRepairRequest, rootDir)
  const sourceWithSupervisorContext = {
    ...source,
    decision,
    eventTail: supervisorContext.eventTail,
    supervisorControls: supervisorContext.supervisorControls,
  }
  return {
    schemaVersion: 1,
    kind: ClientRepairKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: repair.submitPath,
    },
    source: sourceWithSupervisorContext,
    repair: {
      request: repair.request,
      submit: repair.submit,
      status: repair.status,
      decision: repair.decision,
      poll: repair.poll,
    },
    decision: repair.decision,
  }
}

function buildRunEventTailRequest(status, options) {
  const request =
    status.runner?.ledgerSnapshotRequest ?? status.result?.runner?.ledgerSnapshotRequest
  if (!request || typeof request !== 'object') {
    throw new Error(
      'Current task status does not include runner.ledgerSnapshotRequest; cannot observe internal AI events.'
    )
  }

  return {
    ...request,
    afterEventCreatedAt: toOptional(options.afterEventCreatedAt),
    eventLimit: toOptional(options.eventLimit),
    runLimit: toOptional(options.runLimit),
  }
}

function extractSupervisorControls(eventTail) {
  const events = Array.isArray(eventTail?.events) ? eventTail.events : []
  return events.flatMap((event) => {
    const payload = event?.payload
    const action = typeof payload?.action === 'string' ? payload.action : null
    if (!action || !SupervisorControlActions.has(action)) {
      return []
    }

    return [
      {
        eventId: typeof event.id === 'string' ? event.id : null,
        runId: typeof event.runId === 'string' ? event.runId : null,
        action,
        title: typeof event.title === 'string' ? event.title : action,
        summary: typeof event.summary === 'string' ? event.summary : null,
        requestedBy: typeof payload.requestedBy === 'string' ? payload.requestedBy : null,
        delivery: typeof payload.delivery === 'string' ? payload.delivery : null,
        createdAt: Number.isFinite(event.createdAt) ? event.createdAt : null,
        payload,
      },
    ]
  })
}

async function readSupervisorControlsForStatus(gatewayUrl, options, status) {
  if (options.gateway !== 'app') {
    return {
      eventTail: null,
      supervisorControls: [],
    }
  }

  const tailRequest = buildRunEventTailRequest(status, options)
  const tailPayload = await readHttpJson(new URL('/runs/events', `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: tailRequest,
    timeoutMs: options.requestTimeoutMs,
  })
  const eventTail = tailPayload.tail ?? tailPayload
  return {
    eventTail,
    supervisorControls: extractSupervisorControls(eventTail),
  }
}

async function observeTask(gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('observe requires the app gateway because run events live inside the VelarOS main process.')
  }

  const source = await statusTask(gatewayUrl, options, false)
  const tailRequest = buildRunEventTailRequest(source.status, options)
  const { eventTail, supervisorControls } = await readSupervisorControlsForStatus(
    gatewayUrl,
    options,
    source.status
  )
  const decision = buildDecision(source.status, supervisorControls)

  return {
    schemaVersion: 1,
    kind: ObservationKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: null,
      eventPath: '/runs/events',
    },
    roles: {
      externalAi: 'developer-supervisor',
      internalAi: 'velaros-product-runtime-under-test',
    },
    source,
    decision,
    tailRequest,
    eventTail,
    supervisorControls,
  }
}

async function supervisorEvents(gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('supervisor-events requires the app gateway because run events live inside the VelarOS main process.')
  }

  const source = await statusTask(gatewayUrl, options, false)
  const taskId = source.status?.taskId ?? options.taskId
  const workspaceRoot = source.status?.request?.workspaceRoot ?? options.workspaceRoot
  if (!taskId) {
    throw new Error('--task-id is required for supervisor-events when --latest is not used.')
  }
  if (!workspaceRoot) {
    throw new Error('--workspace-root is required for supervisor-events.')
  }

  const eventUrl = new URL(
    `/tasks/${encodeURIComponent(taskId)}/supervisor-events`,
    `${gatewayUrl}/`
  )
  eventUrl.searchParams.set('workspaceRoot', workspaceRoot)
  if (options.afterEventCreatedAt !== null) {
    eventUrl.searchParams.set('afterEventCreatedAt', String(options.afterEventCreatedAt))
  }
  if (options.eventLimit !== null) {
    eventUrl.searchParams.set('eventLimit', String(options.eventLimit))
  }
  if (options.runLimit !== null) {
    eventUrl.searchParams.set('runLimit', String(options.runLimit))
  }

  const payload = await readHttpJson(eventUrl.toString(), {
    timeoutMs: options.requestTimeoutMs,
  })
  const stream = payload.stream ?? payload

  return {
    schemaVersion: 1,
    kind: ClientSupervisorEventsKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      eventPath: `/tasks/${encodeURIComponent(taskId)}/supervisor-events`,
    },
    source,
    stream,
    controls: stream.controls ?? payload.controls ?? [],
  }
}

function buildSupervisorLoopObserved(observation) {
  const decision = observation.decision
  const status = observation.source?.status
  return [
    `Task ${status?.taskId ?? 'unknown'} observed by external supervisor.`,
    `Result status: ${decision?.resultStatus ?? status?.status ?? 'unknown'}.`,
    `Evaluation: ${decision?.outcome ?? 'unknown'} / ${decision?.primaryCategory ?? 'unknown'}.`,
    `Summary: ${decision?.summary ?? 'No structured evaluation summary.'}`,
    `Internal event count: ${observation.eventTail?.eventCount ?? observation.eventTail?.events?.length ?? 0}.`,
  ].join(' ')
}

function buildSupervisorLoopDecisionText(observation) {
  const decision = observation.decision
  return [
    `Recommended action: ${decision?.recommendedAction ?? 'unknown'}.`,
    `Suggested supervisor action: ${decision?.suggestedSupervisorAction ?? 'unknown'}.`,
    `Terminal: ${decision?.terminal === true ? 'yes' : 'no'}.`,
  ].join(' ')
}

function summarizeLoopPolicy(loopPolicy) {
  if (!loopPolicy || typeof loopPolicy !== 'object') {
    return 'No supervisor loop policy was available.'
  }

  return [
    `loopMode=${loopPolicy.loopMode ?? 'unknown'}`,
    `turns=${loopPolicy.supervisorTurnCount ?? 'unknown'}/${loopPolicy.maxSupervisorTurns ?? 'unbounded'}`,
    `remaining=${loopPolicy.remainingSupervisorTurns ?? 'unbounded'}`,
    `autoRepairAllowed=${loopPolicy.autoRepairAllowed === true ? 'true' : 'false'}`,
    loopPolicy.stopReason ? `stopReason=${loopPolicy.stopReason}` : null,
  ]
    .filter(Boolean)
    .join(', ')
}

function buildSupervisorLoopNextWatch(action, decision) {
  if (action.taken && action.kind === 'repair-task') {
    return 'Observe the repair task status and quality evidence before deciding on another action.'
  }
  if (decision?.recommendedAction === 'provide-input') {
    return 'Append supervisor context or provide runtime input if the internal AI is waiting.'
  }
  if (decision?.recommendedAction === 'stop-passed') {
    return 'Review quality evidence and decide whether promotion handoff is appropriate.'
  }
  if (decision?.recommendedAction === 'stop-budget-exhausted') {
    return 'Escalate to human or external review before starting another repair loop.'
  }
  return 'Continue observing the internal AI run ledger and task status.'
}

async function executeSupervisorLoopAction(rootDir, gatewayUrl, options, observation) {
  const decision = observation.decision
  if (!options.act) {
    return {
      requested: false,
      taken: false,
      kind: 'none',
      skippedReason: '--act was not provided; supervise recorded the observation only.',
      result: null,
    }
  }

  if (decision?.recommendedAction !== 'repair') {
    return {
      requested: true,
      taken: false,
      kind: 'none',
      skippedReason: `Recommended action ${decision?.recommendedAction ?? 'unknown'} is not an automatic repair action.`,
      result: null,
    }
  }

  if (decision.loopPolicy?.autoRepairAllowed !== true) {
    return {
      requested: true,
      taken: false,
      kind: 'repair-task',
      skippedReason: `Supervisor loop policy does not allow automatic repair: ${decision.loopPolicy?.stopReason ?? 'autoRepairAllowed=false'}.`,
      result: null,
    }
  }

  if (!decision.repairRequest) {
    return {
      requested: true,
      taken: false,
      kind: 'repair-task',
      skippedReason: 'No repairRequest is available on the current supervisor decision.',
      result: null,
    }
  }

  const repair = await submitTaskPayload(gatewayUrl, options, decision.repairRequest, rootDir)
  return {
    requested: true,
    taken: true,
    kind: 'repair-task',
    skippedReason: null,
    result: {
      request: repair.request,
      submit: repair.submit,
      status: repair.status,
      decision: repair.decision,
      poll: repair.poll,
    },
  }
}

function buildSupervisorLoopTurnOptions(options, observation, action) {
  const status = observation.source?.status
  const decision = observation.decision
  const actionSummary = action.taken
    ? `Executed ${action.kind}.`
    : `No automatic action taken: ${action.skippedReason ?? 'not required'}.`
  const result = action.taken
    ? `Action result: ${action.kind}; decision=${action.result?.decision?.recommendedAction ?? 'unknown'}.`
    : action.skippedReason

  return {
    ...options,
    taskId: status?.taskId ?? options.taskId,
    workspaceRoot: status?.request?.workspaceRoot ?? options.workspaceRoot,
    turnJson: null,
    turnFile: null,
    observed: buildSupervisorLoopObserved(observation),
    decision: buildSupervisorLoopDecisionText(observation),
    actionSummary,
    reasonSummary: summarizeLoopPolicy(decision?.loopPolicy),
    result,
    nextWatch: buildSupervisorLoopNextWatch(action, decision),
    requestedBy: options.requestedBy ?? 'external-ai',
  }
}

async function superviseTask(rootDir, gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('supervise requires the app gateway because it observes run events and records supervisor turns.')
  }

  const observation = await observeTask(gatewayUrl, options)
  const action = await executeSupervisorLoopAction(rootDir, gatewayUrl, options, observation)
  const turn = options.recordTurn
    ? await recordSupervisorTurn(
        rootDir,
        gatewayUrl,
        buildSupervisorLoopTurnOptions(options, observation, action)
      )
    : null

  return {
    schemaVersion: 1,
    kind: ClientSupervisorLoopKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: action.taken && action.kind === 'repair-task' ? '/tasks/execute' : null,
    },
    observation,
    action,
    turn,
    decision: observation.decision,
    nextActions: [
      action.taken
        ? 'Observe the action result and record the next supervisor turn before continuing.'
        : 'Use --act only when the current loopPolicy allows an automatic repair action.',
      'Use append-message, provide-approval, run-quality, or promote-or-handoff explicitly for non-repair actions.',
    ],
  }
}

function finalDecisionForSupervisorLoopTurn(turn) {
  return turn?.action?.result?.decision ?? turn?.decision ?? turn?.observation?.decision ?? null
}

function finalStatusForSupervisorLoopTurn(turn) {
  return (
    turn?.action?.result?.status ??
    turn?.observation?.source?.status ??
    turn?.observation?.source?.status?.result ??
    null
  )
}

function taskIdForSupervisorLoopTurn(turn) {
  return finalStatusForSupervisorLoopTurn(turn)?.taskId ?? null
}

function qualityStatusForSupervisorLoopTurn(turn) {
  return (
    turn?.quality?.quality?.status ??
    turn?.quality?.control?.event?.payload?.status ??
    turn?.quality?.submit?.control?.event?.payload?.status ??
    null
  )
}

function qualityRunIdForSupervisorLoopTurn(turn) {
  return (
    turn?.quality?.quality?.runId ??
    turn?.quality?.request?.qualityRunId ??
    turn?.quality?.control?.event?.payload?.qualityRunId ??
    turn?.quality?.submit?.control?.event?.payload?.qualityRunId ??
    null
  )
}

function shouldContinueSupervisorLoop(turn) {
  const loopDecision = turn?.decision
  const finalDecision = finalDecisionForSupervisorLoopTurn(turn)
  const recommendedAction = finalDecision?.recommendedAction ?? loopDecision?.recommendedAction
  const qualityStatus = qualityStatusForSupervisorLoopTurn(turn)

  if (qualityStatus && qualityStatus !== 'passed') {
    return {
      continue: false,
      stopReason: `quality-${qualityStatus}`,
    }
  }

  if (recommendedAction === 'stop-passed') {
    return {
      continue: false,
      stopReason: 'passed',
    }
  }
  if (recommendedAction === 'stop-budget-exhausted') {
    return {
      continue: false,
      stopReason: 'budget-exhausted',
    }
  }
  if (!turn?.action?.taken) {
    return {
      continue: false,
      stopReason: turn?.action?.requested ? 'action-skipped' : 'observe-only',
    }
  }
  if (turn.action.kind !== 'repair-task') {
    return {
      continue: false,
      stopReason: 'non-repair-action',
    }
  }
  if (recommendedAction !== 'repair') {
    return {
      continue: false,
      stopReason: `action-result-${recommendedAction ?? 'unknown'}`,
    }
  }

  const nextTaskId = taskIdForSupervisorLoopTurn(turn)
  if (!nextTaskId) {
    return {
      continue: false,
      stopReason: 'repair-result-missing-task-id',
    }
  }

  return {
    continue: true,
    stopReason: null,
    nextTaskId,
  }
}

function summarizeSupervisorLoopIssue(turn, index) {
  const decision = finalDecisionForSupervisorLoopTurn(turn)
  const status = finalStatusForSupervisorLoopTurn(turn)
  const qualityStatus = qualityStatusForSupervisorLoopTurn(turn)
  const qualityRunId = qualityRunIdForSupervisorLoopTurn(turn)
  return {
    turn: index + 1,
    taskId: status?.taskId ?? turn?.observation?.source?.status?.taskId ?? null,
    resultStatus: decision?.resultStatus ?? status?.status ?? 'unknown',
    qualityStatus,
    qualityRunId,
    outcome: decision?.outcome ?? 'unknown',
    primaryCategory: decision?.primaryCategory ?? 'unknown',
    recommendedAction: decision?.recommendedAction ?? 'unknown',
    summary: decision?.summary ?? 'No structured summary.',
  }
}

function buildExternalSupervisorEvaluation(turns, stopReason, turnLimit) {
  const finalTurn = turns.at(-1) ?? null
  const finalDecision = finalDecisionForSupervisorLoopTurn(finalTurn)
  const finalStatus = finalStatusForSupervisorLoopTurn(finalTurn)
  const repairActions = turns.filter((turn) => turn?.action?.kind === 'repair-task' && turn.action.taken).length
  const recordedTurns = turns.filter((turn) => turn?.turn?.control?.action === 'record-supervisor-turn').length
  const qualityRuns = turns.filter((turn) => turn?.quality).length
  const latestQualityTurn = turns.findLast((turn) => turn?.quality) ?? null
  const latestQualityStatus = qualityStatusForSupervisorLoopTurn(latestQualityTurn)
  const latestQualityRunId = qualityRunIdForSupervisorLoopTurn(latestQualityTurn)
  const resultStatus = finalDecision?.resultStatus ?? finalStatus?.status ?? 'unknown'
  const recommendedAction = finalDecision?.recommendedAction ?? 'unknown'
  const primaryCategory = finalDecision?.primaryCategory ?? 'unknown'
  let outcome = 'review-required'
  if (latestQualityStatus === 'failed') {
    outcome = 'needs-repair'
  } else if (latestQualityStatus && latestQualityStatus !== 'passed') {
    outcome = 'blocked'
  } else if (recommendedAction === 'stop-passed' || resultStatus === 'passed') {
    outcome = 'passed'
  } else if (recommendedAction === 'repair' || resultStatus === 'failed') {
    outcome = 'needs-repair'
  } else if (
    recommendedAction === 'provide-input' ||
    recommendedAction === 'inspect-blocker' ||
    stopReason === 'budget-exhausted'
  ) {
    outcome = 'blocked'
  }

  const issues = turns
    .map((turn, index) => summarizeSupervisorLoopIssue(turn, index))
    .filter(
      (issue) =>
        (issue.qualityStatus && issue.qualityStatus !== 'passed') ||
        (issue.outcome !== 'passed' && issue.resultStatus !== 'passed')
    )
  const nextActions =
    outcome === 'passed'
      ? ['Review final quality evidence and decide whether promotion handoff is appropriate.']
      : latestQualityStatus && latestQualityStatus !== 'passed'
        ? ['Inspect the latest quality run evidence before starting the next repair turn.']
      : [
          'Inspect the supervisor issues and decide whether to append context, adjust profiles, run quality, or escalate.',
        ]

  return {
    schemaVersion: 1,
    kind: ExternalSupervisorEvaluationKind,
    generatedAt: new Date().toISOString(),
    outcome,
    confidence: outcome === 'passed' ? 'high' : 'medium',
    stopReason,
    loopTurns: turns.length,
    turnLimit,
    repairActions,
    recordedTurns,
    qualityRuns,
    latestQualityStatus,
    latestQualityRunId,
    finalTaskId: finalStatus?.taskId ?? null,
    finalResultStatus: resultStatus,
    finalRecommendedAction: recommendedAction,
    primaryCategory,
    summary:
      outcome === 'passed'
        ? `External supervisor loop reached a passed result after ${turns.length} turn(s) and ${repairActions} repair action(s).`
        : `External supervisor loop stopped with ${outcome} after ${turns.length} turn(s): ${stopReason}.`,
    issues,
    nextActions,
    finalDecision,
  }
}

async function recordSupervisorEvaluation(gatewayUrl, options, evaluation, loop) {
  if (options.gateway !== 'app') {
    throw new Error('record-supervisor-evaluation requires the app gateway because run events live inside the VelarOS main process.')
  }

  const taskId = evaluation?.finalTaskId ?? options.taskId
  if (!taskId) {
    throw new Error('A final task id is required to record a supervisor evaluation.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required to record a supervisor evaluation.')
  }

  const submitPath = `/tasks/${encodeURIComponent(taskId)}/supervisor-evaluation`
  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: {
      workspaceRoot: options.workspaceRoot,
      requestedBy: options.requestedBy ?? 'external-ai',
      summary: evaluation.summary,
      evaluation,
      loop,
    },
    timeoutMs: options.requestTimeoutMs,
  })

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath,
    },
    request: {
      taskId,
      workspaceRoot: options.workspaceRoot,
      requestedBy: options.requestedBy ?? 'external-ai',
      evaluation,
      loop,
    },
    submit: payload,
    status: null,
    decision: null,
    poll: null,
    control: payload.control ?? payload,
  }
}

function shouldVerifySupervisorLoopAction(options, turn) {
  return Boolean(
    options.verifyAfterAction &&
      turn?.action?.taken &&
      turn.action.kind === 'repair-task' &&
      taskIdForSupervisorLoopTurn(turn)
  )
}

function sanitizeQualityRunIdPart(value) {
  return String(value ?? '')
    .replaceAll(/[^A-Za-z0-9._-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function createSupervisorLoopQualityRunId(taskId, turnIndex, options) {
  const base = options.qualityRunId
    ? sanitizeQualityRunIdPart(options.qualityRunId)
    : sanitizeQualityRunIdPart(createQualityRunId(taskId))
  return `${base || 'supervisor-quality'}-turn-${turnIndex + 1}`
}

async function verifySupervisorLoopAction(rootDir, gatewayUrl, options, turn, turnIndex) {
  const taskId = taskIdForSupervisorLoopTurn(turn)
  if (!taskId) return null

  return runQuality(rootDir, gatewayUrl, {
    ...options,
    latest: false,
    taskId,
    qualityRunId: createSupervisorLoopQualityRunId(taskId, turnIndex, options),
  })
}

async function superviseLoopTask(rootDir, gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('supervise-loop requires the app gateway because it observes run events and records supervisor turns.')
  }

  const turnLimit = Math.max(1, Math.round(options.loopTurnLimit ?? 3))
  const turns = []
  let currentOptions = { ...options }
  let stopReason = 'turn-limit-reached'

  for (let index = 0; index < turnLimit; index += 1) {
    const baseTurn = await superviseTask(rootDir, gatewayUrl, currentOptions)
    const turn = shouldVerifySupervisorLoopAction(options, baseTurn)
      ? {
          ...baseTurn,
          quality: await verifySupervisorLoopAction(rootDir, gatewayUrl, options, baseTurn, index),
        }
      : baseTurn
    turns.push(turn)

    const continuation = shouldContinueSupervisorLoop(turn)
    if (!continuation.continue) {
      stopReason = continuation.stopReason
      break
    }

    currentOptions = {
      ...currentOptions,
      latest: false,
      taskId: continuation.nextTaskId,
    }
  }

  const evaluation = buildExternalSupervisorEvaluation(turns, stopReason, turnLimit)
  const loop = {
    turnLimit,
    executedTurns: turns.length,
    stopReason,
    actionCount: turns.filter((turn) => turn?.action?.taken).length,
    repairActionCount: evaluation.repairActions,
    recordedTurnCount: evaluation.recordedTurns,
    qualityRunCount: evaluation.qualityRuns,
    verifyAfterAction: options.verifyAfterAction,
  }
  const evaluationControl = options.recordTurn
    ? await recordSupervisorEvaluation(gatewayUrl, options, evaluation, loop)
    : null

  return {
    schemaVersion: 1,
    kind: ClientExternalSupervisorLoopKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: turns.some((turn) => turn?.action?.taken) ? '/tasks/execute' : null,
      eventPath: '/runs/events',
    },
    loop,
    turns,
    evaluation,
    evaluationControl,
    decision: evaluation.finalDecision,
    nextActions: evaluation.nextActions,
  }
}

async function appendMessage(gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('append-message requires the app gateway because run events live inside the VelarOS main process.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for append-message.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for append-message.')
  }
  if (!options.message || !String(options.message).trim()) {
    throw new Error('--message is required for append-message.')
  }

  const body = {
    workspaceRoot: options.workspaceRoot,
    message: options.message,
    requestedBy: toOptional(options.requestedBy),
  }

  const payload = await readHttpJson(
    new URL(`/tasks/${encodeURIComponent(options.taskId)}/append-message`, `${gatewayUrl}/`).toString(),
    {
      method: 'POST',
      body,
      timeoutMs: options.requestTimeoutMs,
    }
  )

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: `/tasks/${encodeURIComponent(options.taskId)}/append-message`,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      message: options.message,
      requestedBy: options.requestedBy,
    },
    submit: payload,
    status: null,
    decision: null,
    poll: null,
    control: payload.control ?? payload,
  }
}

async function probeTool(rootDir, gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('probe-tool requires the app gateway because internal tools live inside the VelarOS main process.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for probe-tool.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for probe-tool.')
  }
  if (!options.toolName || !String(options.toolName).trim()) {
    throw new Error('--tool is required for probe-tool.')
  }

  const profileOverrides = buildProfileOverrides(rootDir, options)
  const body = {
    workspaceRoot: options.workspaceRoot,
    toolName: options.toolName,
    args: readToolProbeArgs(rootDir, options),
    runId: toOptional(options.runId),
    sessionId: toOptional(options.sessionId),
    requestedBy: toOptional(options.requestedBy),
    recordEvent: options.recordEvent === false ? false : undefined,
    allowHighRisk: options.allowHighRiskTools === true ? true : undefined,
    ...profileOverrides,
  }

  const payload = await readHttpJson(
    new URL(`/tasks/${encodeURIComponent(options.taskId)}/tool-probe`, `${gatewayUrl}/`).toString(),
    {
      method: 'POST',
      body,
      timeoutMs: options.requestTimeoutMs,
    }
  )

  return {
    schemaVersion: 1,
    kind: ClientToolProbeKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: `/tasks/${encodeURIComponent(options.taskId)}/tool-probe`,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      toolName: options.toolName,
      runId: options.runId,
      sessionId: options.sessionId,
      requestedBy: options.requestedBy,
      profileOverrides,
    },
    submit: payload,
    probe: payload.probe ?? payload,
  }
}

async function recordSupervisorTurn(rootDir, gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('record-supervisor-turn requires the app gateway because run events live inside the VelarOS main process.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for record-supervisor-turn.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for record-supervisor-turn.')
  }

  const rawTurnInput = readSupervisorTurnInput(rootDir, options)
  const turnInput =
    rawTurnInput && typeof rawTurnInput === 'object' && !Array.isArray(rawTurnInput)
      ? rawTurnInput
      : {}
  const observed = options.observed ?? turnInput.observed
  const decision = options.decision ?? turnInput.decision
  if (!observed || !String(observed).trim()) {
    throw new Error('--observed or turn.observed is required for record-supervisor-turn.')
  }
  if (!decision || !String(decision).trim()) {
    throw new Error('--decision or turn.decision is required for record-supervisor-turn.')
  }

  const body = {
    workspaceRoot: options.workspaceRoot,
    observed,
    decision,
    actionSummary: toOptional(options.actionSummary ?? turnInput.actionSummary),
    reasonSummary: toOptional(options.reasonSummary ?? turnInput.reasonSummary),
    result: toOptional(options.result ?? turnInput.result),
    nextWatch: toOptional(options.nextWatch ?? turnInput.nextWatch),
    requestedBy: toOptional(options.requestedBy ?? turnInput.requestedBy),
  }
  const submitPath = `/tasks/${encodeURIComponent(options.taskId)}/supervisor-turn`
  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body,
    timeoutMs: options.requestTimeoutMs,
  })

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      ...body,
    },
    submit: payload,
    status: null,
    decision: null,
    poll: null,
    control: payload.control ?? payload,
  }
}

function requireControlChoice(value, field, allowedValues, fallback = null) {
  const raw = value ?? fallback
  if (!raw || !allowedValues.includes(raw)) {
    throw new Error(`--${field} must be one of ${allowedValues.join(', ')}.`)
  }
  return raw
}

function createQualityRunId(taskId) {
  const safeTaskId = String(taskId)
    .replaceAll(/[^A-Za-z0-9._-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return `supervisor-quality-${safeTaskId || 'task'}-${Date.now()}`
}

function compactQualityRunResult(run) {
  if (!run || typeof run !== 'object') return {}
  return {
    runId: run.runId,
    status: run.status,
    mode: run.mode,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    durationMs: run.durationMs,
    requiredSuites: run.selection?.requiredSuites ?? [],
    failedSuites: Array.isArray(run.suites)
      ? run.suites
          .filter((suite) => suite.status === 'failed')
          .map((suite) => ({
            id: suite.id,
            title: suite.title,
            diagnostic: suite.diagnostic ?? null,
            logPath: suite.logPath ?? null,
          }))
      : [],
    qualityAssessment: run.qualityAssessment ?? null,
    docsSync: run.docsSync ?? null,
  }
}

function previewOutput(text) {
  const trimmed = String(text ?? '').trim()
  return trimmed.length > 4_000 ? `${trimmed.slice(0, 4_000)}...[truncated]` : trimmed
}

async function runQuality(rootDir, gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('run-quality requires the app gateway so the quality evidence can be written to the internal AI run ledger.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for run-quality.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for run-quality.')
  }

  const projectRoot = findProjectRoot(options.workspaceRoot ?? rootDir)
  const qualityRunId = options.qualityRunId ?? createQualityRunId(options.taskId)
  const suiteIds = Array.isArray(options.suiteIds) ? options.suiteIds : []
  const qualityArgs = [
    'scripts/quality/run.mjs',
    '--run-id',
    qualityRunId,
    options.qualityMode === 'all' ? '--all' : '--changed',
  ]
  for (const suiteId of suiteIds) {
    qualityArgs.push('--suite', suiteId)
  }
  if (options.baseRef) {
    qualityArgs.push('--base', options.baseRef)
  }
  if (options.qualityPolicy) {
    qualityArgs.push('--quality-policy', options.qualityPolicy)
  }
  if (options.bail) {
    qualityArgs.push('--bail')
  }

  const command = `node ${qualityArgs.join(' ')}`
  const qualityProcess = spawnSync(process.execPath, qualityArgs, {
    cwd: projectRoot,
    encoding: 'utf-8',
    env: { ...process.env, FORCE_COLOR: '0' },
  })
  const config = await loadQualityConfig(projectRoot)
  const runJsonPath = resolve(projectRoot, config.artifactRoot, qualityRunId, 'run.json')
  const run = existsSync(runJsonPath)
    ? JSON.parse(readFileSync(runJsonPath, 'utf-8'))
    : null
  const qualityStatus =
    typeof run?.status === 'string'
      ? run.status
      : qualityProcess.status === 0
        ? 'unknown'
        : 'failed'
  const result = compactQualityRunResult(run)
  const artifacts = run?.artifacts && typeof run.artifacts === 'object' ? run.artifacts : {}
  const submitPath = `/tasks/${encodeURIComponent(options.taskId)}/quality`
  const body = {
    workspaceRoot: options.workspaceRoot,
    qualityRunId,
    status: qualityStatus,
    suiteIds,
    command,
    artifacts,
    qualityPolicy: toOptional(options.qualityPolicy),
    requestedBy: toOptional(options.requestedBy),
    result: {
      ...result,
      exitCode: qualityProcess.status,
      signal: qualityProcess.signal,
      error: qualityProcess.error instanceof Error ? qualityProcess.error.message : null,
      stdoutPreview: previewOutput(qualityProcess.stdout),
      stderrPreview: previewOutput(qualityProcess.stderr),
    },
  }
  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body,
    timeoutMs: options.requestTimeoutMs,
  })

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      qualityRunId,
      suiteIds,
      qualityPolicy: options.qualityPolicy,
      command,
      requestedBy: options.requestedBy,
    },
    submit: payload,
    status: null,
    decision: null,
    poll: null,
    quality: {
      runId: qualityRunId,
      status: qualityStatus,
      exitCode: qualityProcess.status,
      signal: qualityProcess.signal,
      artifacts,
      result,
    },
    control: payload.control ?? payload,
  }
}

async function provideApproval(gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('provide-approval requires the app gateway because run events live inside the VelarOS main process.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for provide-approval.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for provide-approval.')
  }

  const decision = requireControlChoice(options.decision, 'decision', ['approved', 'denied'])
  const riskLevel = requireControlChoice(options.riskLevel, 'risk-level', ['low', 'high'], 'low')
  const submitPath = `/tasks/${encodeURIComponent(options.taskId)}/approval`
  const body = {
    workspaceRoot: options.workspaceRoot,
    decision,
    riskLevel,
    approvalId: toOptional(options.approvalId),
    target: toOptional(options.target),
    reason: toOptional(options.reason),
    requestedBy: toOptional(options.requestedBy),
  }

  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body,
    timeoutMs: options.requestTimeoutMs,
  })

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      decision,
      riskLevel,
      approvalId: options.approvalId,
      target: options.target,
      reason: options.reason,
      requestedBy: options.requestedBy,
    },
    submit: payload,
    status: null,
    decision: null,
    poll: null,
    control: payload.control ?? payload,
  }
}

async function promoteOrHandoff(gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('promote-or-handoff requires the app gateway because promotion is controlled by the VelarOS main process.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for promote-or-handoff.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for promote-or-handoff.')
  }

  const decision = requireControlChoice(options.decision, 'decision', [
    'promote',
    'handoff',
    'reject',
  ])
  const submitPath = `/tasks/${encodeURIComponent(options.taskId)}/promotion`
  const body = {
    workspaceRoot: options.workspaceRoot,
    decision,
    reason: toOptional(options.reason),
    commitMessage: toOptional(options.commitMessage),
    requestedBy: toOptional(options.requestedBy),
  }

  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body,
    timeoutMs: options.requestTimeoutMs,
  })

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      decision,
      reason: options.reason,
      commitMessage: options.commitMessage,
      requestedBy: options.requestedBy,
    },
    submit: payload,
    status: null,
    decision: null,
    poll: null,
    control: payload.control ?? payload,
  }
}

async function setSupervisorProfile(rootDir, gatewayUrl, options, profileControl) {
  if (options.gateway !== 'app') {
    throw new Error(`${profileControl.command} requires the app gateway because run events live inside the VelarOS main process.`)
  }
  if (!options.taskId) {
    throw new Error(`--task-id is required for ${profileControl.command}.`)
  }
  if (!options.workspaceRoot) {
    throw new Error(`--workspace-root is required for ${profileControl.command}.`)
  }
  const profile = readProfileInput(rootDir, options, profileControl.command)
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new Error(`profile must be an object for ${profileControl.command}.`)
  }

  const submitPath = `/tasks/${encodeURIComponent(options.taskId)}/${profileControl.pathSegment}`
  const body = {
    workspaceRoot: options.workspaceRoot,
    profile,
    requestedBy: toOptional(options.requestedBy),
  }

  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body,
    timeoutMs: options.requestTimeoutMs,
  })

  return {
    schemaVersion: 1,
    kind: ClientKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      profile,
      requestedBy: options.requestedBy,
    },
    submit: payload,
    status: null,
    decision: null,
    poll: null,
    control: payload.control ?? payload,
  }
}

async function setExecutionProfile(gatewayUrl, options, rootDir = findProjectRoot()) {
  return setSupervisorProfile(rootDir, gatewayUrl, options, {
    command: 'set-execution-profile',
    pathSegment: 'execution-profile',
  })
}

async function setPermissionProfile(gatewayUrl, options, rootDir = findProjectRoot()) {
  return setSupervisorProfile(rootDir, gatewayUrl, options, {
    command: 'set-permission-profile',
    pathSegment: 'permission-profile',
  })
}

async function setPluginProfile(gatewayUrl, options, rootDir = findProjectRoot()) {
  return setSupervisorProfile(rootDir, gatewayUrl, options, {
    command: 'set-plugin-profile',
    pathSegment: 'plugin-profile',
  })
}

async function runClient(rootDir, options) {
  const gatewayUrl = resolveGatewayUrl(options)
  if (options.command === 'health') {
    return readHttpJson(new URL('/health', `${gatewayUrl}/`).toString(), {
      timeoutMs: options.requestTimeoutMs,
    })
  }
  if (options.command === 'submit') {
    return submitTask(rootDir, gatewayUrl, options)
  }
  if (options.command === 'status') {
    return statusTask(gatewayUrl, options, false)
  }
  if (options.command === 'watch') {
    return statusTask(gatewayUrl, options, true)
  }
  if (options.command === 'observe') {
    return observeTask(gatewayUrl, options)
  }
  if (options.command === 'supervisor-events') {
    return supervisorEvents(gatewayUrl, options)
  }
  if (options.command === 'supervise') {
    return superviseTask(rootDir, gatewayUrl, options)
  }
  if (options.command === 'supervise-loop') {
    return superviseLoopTask(rootDir, gatewayUrl, options)
  }
  if (options.command === 'append-message') {
    return appendMessage(gatewayUrl, options)
  }
  if (options.command === 'probe-tool') {
    return probeTool(rootDir, gatewayUrl, options)
  }
  if (options.command === 'provide-approval') {
    return provideApproval(gatewayUrl, options)
  }
  if (options.command === 'record-supervisor-turn') {
    return recordSupervisorTurn(rootDir, gatewayUrl, options)
  }
  if (options.command === 'run-quality') {
    return runQuality(rootDir, gatewayUrl, options)
  }
  if (options.command === 'promote-or-handoff') {
    return promoteOrHandoff(gatewayUrl, options)
  }
  if (options.command === 'set-execution-profile') {
    return setExecutionProfile(gatewayUrl, options, rootDir)
  }
  if (options.command === 'set-permission-profile') {
    return setPermissionProfile(gatewayUrl, options, rootDir)
  }
  if (options.command === 'set-plugin-profile') {
    return setPluginProfile(gatewayUrl, options, rootDir)
  }
  if (options.command === 'repair') {
    return repairTask(gatewayUrl, options, rootDir)
  }

  throw new Error(`Unknown self-iteration task-client command: ${options.command}`)
}

function printTextResult(result) {
  if (result.kind === ObservationKind) {
    console.info(`Self-iteration supervisor observation: ${result.source.status?.taskId ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Decision: ${result.decision?.recommendedAction ?? 'unknown'}`)
    console.info(`Internal events: ${result.eventTail?.eventCount ?? result.eventTail?.events?.length ?? 'unknown'}`)
    if (result.eventTail?.resumeBrief) {
      console.info('')
      console.info(result.eventTail.resumeBrief)
    }
    return
  }

  if (result.kind === ClientRepairKind) {
    console.info(`Self-iteration repair task client: ${result.source.status?.taskId ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Source decision: ${result.source.decision?.recommendedAction ?? 'unknown'}`)
    console.info(`Repair status: ${result.repair.status?.status ?? 'unknown'}`)
    console.info(`Repair decision: ${result.repair.decision?.recommendedAction ?? 'unknown'}`)
    return
  }

  if (result.kind === ClientSupervisorLoopKind) {
    console.info(`Self-iteration supervisor loop: ${result.observation?.source?.status?.taskId ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Decision: ${result.decision?.recommendedAction ?? 'unknown'}`)
    console.info(`Action: ${result.action?.kind ?? 'none'} / ${result.action?.taken ? 'taken' : 'skipped'}`)
    return
  }

  if (result.kind === ClientSupervisorEventsKind) {
    console.info(`Self-iteration supervisor events: ${result.source?.status?.taskId ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Controls: ${result.controls?.length ?? 0}`)
    console.info(`Latest event: ${result.stream?.latestEventCreatedAt ?? 'none'}`)
    return
  }

  if (result.kind === ClientToolProbeKind) {
    console.info(`Self-iteration tool probe: ${result.probe?.toolName ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Status: ${result.probe?.status ?? 'unknown'}`)
    console.info(`Visible: ${result.probe?.visible ? 'yes' : 'no'}`)
    if (result.probe?.error) {
      console.info(`Error: ${result.probe.error}`)
    }
    return
  }

  if (result.kind === ClientExternalSupervisorLoopKind) {
    console.info(`Self-iteration external supervisor loop: ${result.evaluation?.finalTaskId ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Outcome: ${result.evaluation?.outcome ?? 'unknown'}`)
    console.info(`Turns: ${result.loop?.executedTurns ?? 0}/${result.loop?.turnLimit ?? 'unknown'}`)
    console.info(`Stop reason: ${result.loop?.stopReason ?? 'unknown'}`)
    return
  }

  if (result.kind !== ClientKind) {
    console.info(JSON.stringify(result, null, 2))
    return
  }

  console.info(`Self-iteration task client: ${result.status?.taskId ?? 'unknown'}`)
  console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
  if (result.control) {
    console.info(`Control: ${result.control.action ?? 'unknown'} / ${result.control.status ?? 'unknown'}`)
    return
  }
  console.info(`Status: ${result.status?.status ?? 'unknown'}`)
  console.info(`Decision: ${result.decision?.recommendedAction ?? 'unknown'}`)
  console.info(`Evaluation: ${result.decision?.outcome ?? 'unknown'} / ${result.decision?.primaryCategory ?? 'unknown'}`)

  if (result.decision?.repairRequest) {
    console.info('Repair handoff: POST /tasks/execute with decision.repairRequest')
  }
}

async function main() {
  const rootDir = findProjectRoot()
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  const result = await runClient(rootDir, options)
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

export {
  appendMessage,
  buildDecision,
  buildStatusUrl,
  observeTask,
  parseArgs,
  probeTool,
  provideApproval,
  promoteOrHandoff,
  readHttpJson,
  recordSupervisorTurn,
  repairTask,
  resolveGatewayUrl,
  runClient,
  runQuality,
  setExecutionProfile,
  setPermissionProfile,
  setPluginProfile,
  statusTask,
  supervisorEvents,
  superviseLoopTask,
  superviseTask,
  submitTaskPayload,
  waitForTaskStatus,
}
