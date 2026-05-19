import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { findProjectRoot, writeJsonFile } from '../quality/common.mjs'

const ClientKind = 'velaros.selfIterationTaskClientRun'
const ClientRepairKind = 'velaros.selfIterationTaskClientRepairRun'
const ObservationKind = 'velaros.selfIterationSupervisorObservation'
const DecisionKind = 'velaros.selfIterationTaskClientDecision'
const DefaultAppGatewayUrl = 'http://127.0.0.1:8788'
const DefaultStandaloneGatewayUrl = 'http://127.0.0.1:8787'
const TerminalStatuses = new Set(['passed', 'failed', 'blocked', 'needs-input', 'promoted'])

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

function createRepairRequest(status, evaluation) {
  const original = status.request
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
  }
}

function isTerminalStatus(status) {
  return TerminalStatuses.has(status?.status ?? status?.result?.status)
}

function buildDecision(status) {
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
    repairRequest = createRepairRequest(status, repairEvaluation)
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
  const repairRequest = source.decision?.repairRequest
  if (!repairRequest) {
    throw new Error(
      `Current task decision is "${source.decision?.recommendedAction ?? 'unknown'}"; no repairRequest is available.`
    )
  }

  const repair = await submitTaskPayload(gatewayUrl, options, repairRequest)
  return {
    schemaVersion: 1,
    kind: ClientRepairKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: repair.submitPath,
    },
    source,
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

async function observeTask(gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('observe requires the app gateway because run events live inside the VelarOS main process.')
  }

  const source = await statusTask(gatewayUrl, options, false)
  const tailRequest = buildRunEventTailRequest(source.status, options)
  const tailPayload = await readHttpJson(new URL('/runs/events', `${gatewayUrl}/`).toString(), {
    method: 'POST',
    body: tailRequest,
    timeoutMs: options.requestTimeoutMs,
  })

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
    decision: source.decision,
    tailRequest,
    eventTail: tailPayload.tail ?? tailPayload,
  }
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
  buildDecision,
  buildStatusUrl,
  parseArgs,
  runClient,
  waitForTaskStatus,
}
