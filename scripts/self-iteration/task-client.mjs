import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { findProjectRoot, loadQualityConfig, writeJsonFile } from '../quality/common.mjs'

import {
  arrayStringFlag,
  booleanFlag,
  constFlag,
  customFlag,
  numberFlag,
  parseFlagArgs,
  stringFlag,
} from './lib/arg-parser.mjs'
import {
  createClientOptions,
  DefaultAppGatewayUrl,
  DefaultStandaloneGatewayUrl,
  resolveGatewayUrl,
  validateClientOptions,
} from './lib/client-options.mjs'
import { readHttpJson } from './lib/http-json.mjs'
import {
  compactUndefinedFields,
  objectOrNull,
  readJsonInput,
  readOptionalJsonInput,
  toOptional,
  uniqueNonEmptyStrings,
} from './lib/runtime-utils.mjs'

const ClientKind = 'velaros.selfIterationTaskClientRun'
const ClientRepairKind = 'velaros.selfIterationTaskClientRepairRun'
const ClientSupervisorLoopKind = 'velaros.selfIterationSupervisorLoopRun'
const ClientExternalSupervisorLoopKind = 'velaros.selfIterationExternalSupervisorLoopRun'
const ClientSupervisorEventsKind = 'velaros.selfIterationTaskClientSupervisorEventsRun'
const ClientToolProbeKind = 'velaros.selfIterationTaskClientToolProbeRun'
const ClientRuntimeContextKind = 'velaros.selfIterationTaskClientRuntimeContextRun'
const ClientTakeoverTurnKind = 'velaros.selfIterationTaskClientTakeoverTurnRun'
const ExternalSupervisorEvaluationKind = 'velaros.selfIterationExternalSupervisorEvaluation'
const ObservationKind = 'velaros.selfIterationSupervisorObservation'
const DecisionKind = 'velaros.selfIterationTaskClientDecision'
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
  'takeover-turn',
])

const ClientFlagSpecs = [
  booleanFlag(['--help', '-h'], 'help'),
  stringFlag(['--file'], 'file'),
  stringFlag(['--gateway'], 'gateway'),
  stringFlag(['--url'], 'url'),
  stringFlag(['--workspace-root'], 'workspaceRoot'),
  stringFlag(['--task-id'], 'taskId'),
  stringFlag(['--run-id'], 'runId'),
  stringFlag(['--session-id'], 'sessionId'),
  booleanFlag(['--latest'], 'latest'),
  booleanFlag(['--poll'], 'poll'),
  booleanFlag(['--json'], 'json'),
  stringFlag(['--output'], 'output'),
  numberFlag(['--interval-ms'], 'intervalMs'),
  numberFlag(['--max-interval-ms'], 'maxIntervalMs'),
  numberFlag(['--poll-timeout-ms'], 'pollTimeoutMs'),
  numberFlag(['--request-timeout-ms'], 'requestTimeoutMs'),
  numberFlag(['--after-event-created-at'], 'afterEventCreatedAt'),
  numberFlag(['--event-limit'], 'eventLimit'),
  numberFlag(['--run-limit'], 'runLimit'),
  stringFlag(['--message'], 'message'),
  stringFlag(['--instruction'], 'instruction'),
  stringFlag(['--intent', '--takeover-intent'], 'takeoverIntent'),
  arrayStringFlag(['--observation'], 'observations'),
  arrayStringFlag(['--completed-action'], 'completedActions'),
  stringFlag(['--tool', '--tool-name'], 'toolName'),
  stringFlag(['--args-json'], 'toolArgsJson'),
  stringFlag(['--args-file'], 'toolArgsFile'),
  stringFlag(['--requested-by'], 'requestedBy'),
  stringFlag(['--decision'], 'decision'),
  stringFlag(['--risk-level'], 'riskLevel'),
  stringFlag(['--approval-id'], 'approvalId'),
  stringFlag(['--target'], 'target'),
  stringFlag(['--reason'], 'reason'),
  stringFlag(['--commit-message'], 'commitMessage'),
  stringFlag(['--observed'], 'observed'),
  stringFlag(['--action-summary'], 'actionSummary'),
  stringFlag(['--reason-summary'], 'reasonSummary'),
  stringFlag(['--result'], 'result'),
  stringFlag(['--next-watch'], 'nextWatch'),
  stringFlag(['--turn-json'], 'turnJson'),
  stringFlag(['--turn-file'], 'turnFile'),
  arrayStringFlag(['--suite'], 'suiteIds'),
  stringFlag(['--quality-run-id'], 'qualityRunId'),
  stringFlag(['--quality-policy'], 'qualityPolicy'),
  constFlag(['--all'], 'qualityMode', 'all'),
  constFlag(['--changed'], 'qualityMode', 'changed'),
  stringFlag(['--base'], 'baseRef'),
  booleanFlag(['--bail'], 'bail'),
  stringFlag(['--profile-json'], 'profileJson'),
  stringFlag(['--profile-file'], 'profileFile'),
  stringFlag(['--execution-profile-json'], 'executionProfileJson'),
  stringFlag(['--execution-profile-file'], 'executionProfileFile'),
  stringFlag(['--plugin-profile-json'], 'pluginProfileJson'),
  stringFlag(['--plugin-profile-file'], 'pluginProfileFile'),
  stringFlag(['--permission-profile-json'], 'permissionProfileJson'),
  stringFlag(['--permission-profile-file'], 'permissionProfileFile'),
  stringFlag(['--supervisor-profile-json'], 'supervisorProfileJson'),
  stringFlag(['--supervisor-profile-file'], 'supervisorProfileFile'),
  stringFlag(['--agent-mode'], 'agentMode'),
  stringFlag(['--orchestrator-mode'], 'orchestratorMode'),
  stringFlag(['--orchestrator-phase'], 'orchestratorPhase'),
  stringFlag(['--provider'], 'providerId'),
  stringFlag(['--model'], 'modelId'),
  stringFlag(['--team-profile'], 'teamProfileId'),
  stringFlag(['--thinking-depth'], 'thinkingDepth'),
  numberFlag(['--max-steps'], 'maxSteps'),
  numberFlag(['--runner-timeout-ms'], 'runnerTimeoutMs'),
  arrayStringFlag(['--enable-plugin'], 'enabledPluginIds'),
  arrayStringFlag(['--disable-plugin'], 'disabledPluginIds'),
  arrayStringFlag(['--plugin-config'], 'pluginConfigRefs'),
  booleanFlag(['--allow-inactive-plugin-suggestions'], 'allowInactivePluginSuggestions'),
  booleanFlag(['--no-inactive-plugin-suggestions'], 'allowInactivePluginSuggestions', false),
  stringFlag(['--permission-mode'], 'permissionMode'),
  booleanFlag(['--allow-high-risk-tools', '--allow-high-risk'], 'allowHighRiskTools'),
  booleanFlag(['--allow-destructive-git'], 'allowDestructiveGit'),
  booleanFlag(['--allow-outside-workspace-write'], 'allowOutsideWorkspaceWrite'),
  booleanFlag(['--include-system-prompt'], 'includeSystemPrompt'),
  booleanFlag(['--no-system-prompt'], 'includeSystemPrompt', false),
  booleanFlag(['--include-tool-schemas'], 'includeToolSchemas'),
  booleanFlag(['--no-tool-schemas'], 'includeToolSchemas', false),
  booleanFlag(['--prefer-live-context'], 'preferLiveContext'),
  booleanFlag(['--force-synthetic-context'], 'preferLiveContext', false),
  arrayStringFlag(['--require-human-confirmation-for'], 'requireHumanConfirmationFor'),
  stringFlag(['--supervisor-loop-mode'], 'supervisorLoopMode'),
  numberFlag(['--max-supervisor-turns'], 'maxSupervisorTurns'),
  booleanFlag(['--stop-on-first-failure'], 'stopOnFirstFailure'),
  stringFlag(['--append-strategy'], 'appendStrategy'),
  booleanFlag(['--act'], 'act'),
  customFlag(['--no-record'], (options) => {
    options.recordTurn = false
    options.recordEvent = false
  }),
  booleanFlag(['--verify-after-action'], 'verifyAfterAction'),
  numberFlag(['--loop-turn-limit'], 'loopTurnLimit'),
]

function parseArgs(argv) {
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help'
  const options = createClientOptions(command)
  parseFlagArgs(argv, options, ClientFlagSpecs, {
    startIndex: command === 'help' ? 0 : 1,
    label: 'self-iteration task-client argument',
  })
  validateClientOptions(options)
  return options
}

function printHelp() {
  console.info('Usage:')
  console.info('  node scripts/self-iteration/task-client.mjs submit --file <request.json> [--url <app-url>] [--poll] [--json]')
  console.info('    profile flags: [--agent-mode solo|team] [--orchestrator-mode off|on] [--provider <id>] [--model <id>] [--max-steps <n>] [--enable-plugin <id>] [--permission-mode low-risk-auto|full-access]')
  console.info('  node scripts/self-iteration/task-client.mjs status --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs watch --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs observe --workspace-root <path> [--task-id <id>|--latest] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs supervisor-events --workspace-root <path> [--task-id <id>|--latest] [--event-limit <n>] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs append-message --workspace-root <path> --task-id <id> --message <text> [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs probe-tool --workspace-root <path> --task-id <id> --tool <tool-name> [--args-json <json>|--args-file <path>] [--enable-plugin <id>] [--permission-mode full-access --allow-high-risk] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs runtime-context --workspace-root <path> --task-id <id> [--message <text>] [--force-synthetic-context] [--no-tool-schemas] [--json]')
  console.info('  node scripts/self-iteration/task-client.mjs takeover-turn --workspace-root <path> --task-id <id> --instruction <text> [--intent inspect|act|verify|repair|promote|handoff] [--json]')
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

const isPresentOption = (value) => value !== null && value !== undefined
const hasItems = (value) => Array.isArray(value) && value.length > 0

const ProfileOverlayFieldSpecs = {
  execution: [
    { optionKey: 'agentMode', profileKey: 'agentMode' },
    { optionKey: 'orchestratorMode', profileKey: 'orchestratorMode' },
    { optionKey: 'providerId', profileKey: 'providerId' },
    { optionKey: 'modelId', profileKey: 'modelId' },
    { optionKey: 'teamProfileId', profileKey: 'teamProfileId' },
    { optionKey: 'thinkingDepth', profileKey: 'thinkingDepth' },
    { optionKey: 'maxSteps', profileKey: 'maxSteps', isPresent: isPresentOption, map: Math.round },
    {
      optionKey: 'runnerTimeoutMs',
      profileKey: 'timeoutMs',
      isPresent: isPresentOption,
      map: Math.round,
    },
  ],
  plugin: [
    {
      optionKey: 'enabledPluginIds',
      profileKey: 'enabledPluginIds',
      isPresent: hasItems,
      map: uniqueNonEmptyStrings,
    },
    {
      optionKey: 'disabledPluginIds',
      profileKey: 'disabledPluginIds',
      isPresent: hasItems,
      map: uniqueNonEmptyStrings,
    },
    {
      optionKey: 'pluginConfigRefs',
      profileKey: 'pluginConfigRefs',
      isPresent: hasItems,
      map: uniqueNonEmptyStrings,
    },
    {
      optionKey: 'allowInactivePluginSuggestions',
      profileKey: 'allowInactivePluginSuggestions',
      isPresent: isPresentOption,
    },
  ],
  permission: [
    { optionKey: 'permissionMode', profileKey: 'approvalMode' },
    {
      optionKey: 'allowHighRiskTools',
      profileKey: 'allowHighRiskTools',
      isPresent: isPresentOption,
    },
    {
      optionKey: 'allowDestructiveGit',
      profileKey: 'allowDestructiveGit',
      isPresent: isPresentOption,
    },
    {
      optionKey: 'allowOutsideWorkspaceWrite',
      profileKey: 'allowOutsideWorkspaceWrite',
      isPresent: isPresentOption,
    },
    {
      optionKey: 'requireHumanConfirmationFor',
      profileKey: 'requireHumanConfirmationFor',
      isPresent: hasItems,
      map: uniqueNonEmptyStrings,
    },
  ],
  supervisor: [
    { optionKey: 'supervisorLoopMode', profileKey: 'loopMode' },
    {
      optionKey: 'maxSupervisorTurns',
      profileKey: 'maxSupervisorTurns',
      isPresent: isPresentOption,
      map: Math.round,
    },
    {
      optionKey: 'stopOnFirstFailure',
      profileKey: 'stopOnFirstFailure',
      isPresent: isPresentOption,
    },
    { optionKey: 'appendStrategy', profileKey: 'appendStrategy' },
  ],
}

function applyOverlayFieldSpecs(target, options, specs) {
  for (const spec of specs) {
    const value = options[spec.optionKey]
    const isPresent = spec.isPresent ?? Boolean
    if (!isPresent(value)) continue
    target[spec.profileKey] = spec.map ? spec.map(value) : value
  }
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
  applyOverlayFieldSpecs(executionOverlay, options, ProfileOverlayFieldSpecs.execution)

  const pluginOverlay = { ...(pluginProfile ?? {}) }
  applyOverlayFieldSpecs(pluginOverlay, options, ProfileOverlayFieldSpecs.plugin)

  const permissionOverlay = { ...(permissionProfile ?? {}) }
  applyOverlayFieldSpecs(permissionOverlay, options, ProfileOverlayFieldSpecs.permission)

  const supervisorOverlay = { ...(supervisorProfile ?? {}) }
  applyOverlayFieldSpecs(supervisorOverlay, options, ProfileOverlayFieldSpecs.supervisor)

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

async function runtimeContext(rootDir, gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('runtime-context requires the app gateway because model runtime context lives inside the VelarOS main process.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for runtime-context.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for runtime-context.')
  }

  const profileOverrides = buildProfileOverrides(rootDir, options)
  const body = {
    workspaceRoot: options.workspaceRoot,
    runId: toOptional(options.runId),
    sessionId: toOptional(options.sessionId),
    requestedBy: toOptional(options.requestedBy),
    message: toOptional(options.message),
    orchestratorPhase: toOptional(options.orchestratorPhase),
    includeSystemPrompt: options.includeSystemPrompt === false ? false : undefined,
    includeToolSchemas: options.includeToolSchemas === false ? false : undefined,
    preferLiveContext: options.preferLiveContext === false ? false : undefined,
    recordEvent: options.recordEvent === false ? false : undefined,
    ...profileOverrides,
  }

  const payload = await readHttpJson(
    new URL(`/tasks/${encodeURIComponent(options.taskId)}/runtime-context`, `${gatewayUrl}/`).toString(),
    {
      method: 'POST',
      body,
      timeoutMs: options.requestTimeoutMs,
    }
  )

  return {
    schemaVersion: 1,
    kind: ClientRuntimeContextKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: `/tasks/${encodeURIComponent(options.taskId)}/runtime-context`,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      runId: options.runId,
      sessionId: options.sessionId,
      requestedBy: options.requestedBy,
      message: options.message,
      profileOverrides,
    },
    submit: payload,
    runtimeContext: payload.runtimeContext ?? payload,
  }
}

async function takeoverTurn(rootDir, gatewayUrl, options) {
  if (options.gateway !== 'app') {
    throw new Error('takeover-turn requires the app gateway because internal runtime control lives inside the VelarOS main process.')
  }
  if (!options.taskId) {
    throw new Error('--task-id is required for takeover-turn.')
  }
  if (!options.workspaceRoot) {
    throw new Error('--workspace-root is required for takeover-turn.')
  }

  const instruction = options.instruction ?? options.message
  if (!instruction || !String(instruction).trim()) {
    throw new Error('--instruction or --message is required for takeover-turn.')
  }

  const profileOverrides = buildProfileOverrides(rootDir, options)
  const body = {
    workspaceRoot: options.workspaceRoot,
    runId: toOptional(options.runId),
    sessionId: toOptional(options.sessionId),
    requestedBy: toOptional(options.requestedBy),
    instruction,
    intent: toOptional(options.takeoverIntent),
    observations: options.observations ?? [],
    completedActions: options.completedActions ?? [],
    orchestratorPhase: toOptional(options.orchestratorPhase),
    includeSystemPrompt: options.includeSystemPrompt === false ? false : undefined,
    includeToolSchemas: options.includeToolSchemas === false ? false : undefined,
    preferLiveContext: options.preferLiveContext === false ? false : undefined,
    recordEvent: options.recordEvent === false ? false : undefined,
    ...profileOverrides,
  }

  const payload = await readHttpJson(
    new URL(`/tasks/${encodeURIComponent(options.taskId)}/takeover-turn`, `${gatewayUrl}/`).toString(),
    {
      method: 'POST',
      body,
      timeoutMs: options.requestTimeoutMs,
    }
  )

  return {
    schemaVersion: 1,
    kind: ClientTakeoverTurnKind,
    generatedAt: new Date().toISOString(),
    gateway: {
      mode: options.gateway,
      url: gatewayUrl,
      submitPath: `/tasks/${encodeURIComponent(options.taskId)}/takeover-turn`,
    },
    request: {
      taskId: options.taskId,
      workspaceRoot: options.workspaceRoot,
      runId: options.runId,
      sessionId: options.sessionId,
      requestedBy: options.requestedBy,
      instruction,
      intent: options.takeoverIntent,
      observations: options.observations ?? [],
      completedActions: options.completedActions ?? [],
      profileOverrides,
    },
    submit: payload,
    takeoverTurn: payload.takeoverTurn ?? payload,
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

const ClientCommandHandlers = {
  health: async ({ gatewayUrl, options }) =>
    readHttpJson(new URL('/health', `${gatewayUrl}/`).toString(), {
      timeoutMs: options.requestTimeoutMs,
    }),
  submit: async ({ rootDir, gatewayUrl, options }) => submitTask(rootDir, gatewayUrl, options),
  status: async ({ gatewayUrl, options }) => statusTask(gatewayUrl, options, false),
  watch: async ({ gatewayUrl, options }) => statusTask(gatewayUrl, options, true),
  observe: async ({ gatewayUrl, options }) => observeTask(gatewayUrl, options),
  'supervisor-events': async ({ gatewayUrl, options }) => supervisorEvents(gatewayUrl, options),
  supervise: async ({ rootDir, gatewayUrl, options }) => superviseTask(rootDir, gatewayUrl, options),
  'supervise-loop': async ({ rootDir, gatewayUrl, options }) =>
    superviseLoopTask(rootDir, gatewayUrl, options),
  'append-message': async ({ gatewayUrl, options }) => appendMessage(gatewayUrl, options),
  'probe-tool': async ({ rootDir, gatewayUrl, options }) => probeTool(rootDir, gatewayUrl, options),
  'runtime-context': async ({ rootDir, gatewayUrl, options }) =>
    runtimeContext(rootDir, gatewayUrl, options),
  'takeover-turn': async ({ rootDir, gatewayUrl, options }) =>
    takeoverTurn(rootDir, gatewayUrl, options),
  'provide-approval': async ({ gatewayUrl, options }) => provideApproval(gatewayUrl, options),
  'record-supervisor-turn': async ({ rootDir, gatewayUrl, options }) =>
    recordSupervisorTurn(rootDir, gatewayUrl, options),
  'run-quality': async ({ rootDir, gatewayUrl, options }) => runQuality(rootDir, gatewayUrl, options),
  'promote-or-handoff': async ({ gatewayUrl, options }) => promoteOrHandoff(gatewayUrl, options),
  'set-execution-profile': async ({ rootDir, gatewayUrl, options }) =>
    setExecutionProfile(gatewayUrl, options, rootDir),
  'set-permission-profile': async ({ rootDir, gatewayUrl, options }) =>
    setPermissionProfile(gatewayUrl, options, rootDir),
  'set-plugin-profile': async ({ rootDir, gatewayUrl, options }) =>
    setPluginProfile(gatewayUrl, options, rootDir),
  repair: async ({ rootDir, gatewayUrl, options }) => repairTask(gatewayUrl, options, rootDir),
}

async function runClient(rootDir, options) {
  const gatewayUrl = resolveGatewayUrl(options)
  const handler = ClientCommandHandlers[options.command]
  if (!handler) throw new Error(`Unknown self-iteration task-client command: ${options.command}`)
  return handler({ rootDir, gatewayUrl, options })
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

  if (result.kind === ClientRuntimeContextKind) {
    console.info(`Self-iteration runtime context: ${result.runtimeContext?.source ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Session: ${result.runtimeContext?.sessionId ?? 'unknown'}`)
    console.info(`Model: ${result.runtimeContext?.model?.provider ?? '-'} ${result.runtimeContext?.model?.model ?? '-'}`)
    console.info(`Tools: ${result.runtimeContext?.toolCount ?? 0}`)
    console.info(`Prompt segments: ${result.runtimeContext?.promptSegmentCount ?? 0}`)
    return
  }

  if (result.kind === ClientTakeoverTurnKind) {
    console.info(`Self-iteration takeover turn: ${result.takeoverTurn?.intent ?? 'unknown'}`)
    console.info(`Gateway: ${result.gateway.mode} ${result.gateway.url}`)
    console.info(`Session: ${result.takeoverTurn?.sessionId ?? 'unknown'}`)
    console.info(`Context: ${result.takeoverTurn?.runtimeContext?.source ?? 'unknown'}`)
    console.info(`Tools: ${result.takeoverTurn?.runtimeContext?.toolCount ?? 0}`)
    console.info(`Action routes: ${result.takeoverTurn?.actionRoutes?.length ?? 0}`)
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
  runtimeContext,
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
  takeoverTurn,
  waitForTaskStatus,
}
