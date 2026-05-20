import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { findProjectRoot, loadQualityConfig, writeJsonFile } from '../quality/common.mjs'

const ClientKind = 'velaros.selfIterationTaskClientRun'
const ClientRepairKind = 'velaros.selfIterationTaskClientRepairRun'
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
  'run-quality',
  'set-execution-profile',
  'set-permission-profile',
  'set-plugin-profile',
])

function parseArgs(argv) {
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help'
  const options = {
    command,
    file: null,
    gateway: 'app',
    url: null,
    workspaceRoot: null,
    taskId: null,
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
    requestedBy: null,
    decision: null,
    riskLevel: null,
    approvalId: null,
    target: null,
    reason: null,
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

  return options
}

function printHelp() {
  console.info('Usage:')
  console.info('  node scripts/self-iteration/task-client.mjs submit --file <request.json> [--url <app-url>] [--poll] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs status --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs watch --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs observe --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs append-message --workspace-root <path> --task-id <id> --message <text> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs provide-approval --workspace-root <path> --task-id <id> --decision approved|denied [--risk-level low|high] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs record-supervisor-turn --workspace-root <path> --task-id <id> --observed <text> --decision <text> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs run-quality --workspace-root <path> --task-id <id> [--suite <id>] [--quality-policy changed|focused|full] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs set-execution-profile --workspace-root <path> --task-id <id> --profile-json <json> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs set-permission-profile --workspace-root <path> --task-id <id> --profile-json <json> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs set-plugin-profile --workspace-root <path> --task-id <id> --profile-json <json> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs repair --workspace-root <path> [--task-id <id>|--latest] [--poll] [--json]')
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
  throw new Error(`--profile-json or --profile-file is required for ${commandLabel}.`)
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
      }
    }
  }
  return selected?.profile ?? null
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

  return {
    ...(executionProfile ? { executionProfile } : {}),
    ...(pluginProfile ? { pluginProfile } : {}),
    ...(permissionProfile ? { permissionProfile } : {}),
  }
}

function createRepairRequest(status, evaluation, supervisorControls = []) {
  const original = status.request
  const profiles = {
    ...(original.executionProfile ? { executionProfile: original.executionProfile } : {}),
    ...(original.pluginProfile ? { pluginProfile: original.pluginProfile } : {}),
    ...(original.permissionProfile ? { permissionProfile: original.permissionProfile } : {}),
    ...(original.supervisorProfile ? { supervisorProfile: original.supervisorProfile } : {}),
    ...supervisorProfileOverrides(supervisorControls),
  }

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

function buildDecision(status, supervisorControls = []) {
  const evaluation = status.evaluation ?? status.result?.evaluation
  const resultStatus = status.status ?? status.result?.status ?? 'unknown'
  const outcome = evaluation?.outcome ?? 'unknown'
  let recommendedAction = 'poll'
  let terminal = false
  let repairRequest = null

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
    recommendedAction = 'repair'
    terminal = true
    repairRequest = createRepairRequest(status, repairEvaluation, supervisorControls)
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
    primaryCategory: evaluation?.primaryCategory ?? 'unknown',
    confidence: evaluation?.confidence ?? 'low',
    terminal,
    recommendedAction,
    summary: evaluation?.summary ?? `Task ${status.taskId} is not settled yet.`,
    nextActions: status.nextActions ?? status.result?.nextActions ?? [],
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

async function submitTaskPayload(gatewayUrl, options, input) {
  const request = taskRequestFromInput(input)
  const submitPath = options.gateway === 'standalone' ? '/tasks/run' : '/tasks/execute'
  const submit = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: input,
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
  const submitted = await submitTaskPayload(gatewayUrl, options, input)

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

async function repairTask(gatewayUrl, options) {
  const source = await statusTask(gatewayUrl, options, false)
  const supervisorContext = await readSupervisorControlsForStatus(gatewayUrl, options, source.status)
  const decision = buildDecision(source.status, supervisorContext.supervisorControls)
  const repairRequest = decision?.repairRequest
  if (!repairRequest) {
    throw new Error(
      `Current task decision is "${decision?.recommendedAction ?? 'unknown'}"; no repairRequest is available.`
    )
  }

  const repair = await submitTaskPayload(gatewayUrl, options, repairRequest)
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
    ...(options.afterEventCreatedAt === null
      ? {}
      : { afterEventCreatedAt: options.afterEventCreatedAt }),
    ...(options.eventLimit === null ? {} : { eventLimit: options.eventLimit }),
    ...(options.runLimit === null ? {} : { runLimit: options.runLimit }),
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

  const payload = await readHttpJson(
    new URL(`/tasks/${encodeURIComponent(options.taskId)}/append-message`, `${gatewayUrl}/`).toString(),
    {
      method: 'POST',
      body: {
        workspaceRoot: options.workspaceRoot,
        message: options.message,
        ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}),
      },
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
    ...(options.actionSummary ?? turnInput.actionSummary
      ? { actionSummary: options.actionSummary ?? turnInput.actionSummary }
      : {}),
    ...(options.reasonSummary ?? turnInput.reasonSummary
      ? { reasonSummary: options.reasonSummary ?? turnInput.reasonSummary }
      : {}),
    ...(options.result ?? turnInput.result ? { result: options.result ?? turnInput.result } : {}),
    ...(options.nextWatch ?? turnInput.nextWatch
      ? { nextWatch: options.nextWatch ?? turnInput.nextWatch }
      : {}),
    ...(options.requestedBy ?? turnInput.requestedBy
      ? { requestedBy: options.requestedBy ?? turnInput.requestedBy }
      : {}),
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
  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: {
      workspaceRoot: options.workspaceRoot,
      qualityRunId,
      status: qualityStatus,
      suiteIds,
      ...(options.qualityPolicy ? { qualityPolicy: options.qualityPolicy } : {}),
      command,
      artifacts,
      result: {
        ...result,
        exitCode: qualityProcess.status,
        signal: qualityProcess.signal,
        error: qualityProcess.error instanceof Error ? qualityProcess.error.message : null,
        stdoutPreview: previewOutput(qualityProcess.stdout),
        stderrPreview: previewOutput(qualityProcess.stderr),
      },
      ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}),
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
  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: {
      workspaceRoot: options.workspaceRoot,
      decision,
      riskLevel,
      ...(options.approvalId ? { approvalId: options.approvalId } : {}),
      ...(options.target ? { target: options.target } : {}),
      ...(options.reason ? { reason: options.reason } : {}),
      ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}),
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
  const payload = await readHttpJson(new URL(submitPath, `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: {
      workspaceRoot: options.workspaceRoot,
      profile,
      ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}),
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
  if (options.command === 'append-message') {
    return appendMessage(gatewayUrl, options)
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
    return repairTask(gatewayUrl, options)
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
  provideApproval,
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
  submitTaskPayload,
  waitForTaskStatus,
}
