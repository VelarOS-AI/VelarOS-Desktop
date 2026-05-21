const DefaultAppGatewayUrl = 'http://127.0.0.1:8788'
const DefaultStandaloneGatewayUrl = 'http://127.0.0.1:8787'

const PositiveNumberOptionKeys = [
  'intervalMs',
  'maxIntervalMs',
  'pollTimeoutMs',
  'requestTimeoutMs',
]

const NullablePositiveNumberOptionKeys = [
  'eventLimit',
  'runLimit',
  'maxSteps',
  'runnerTimeoutMs',
  'maxSupervisorTurns',
  'loopTurnLimit',
]

function createClientOptions(command = 'help', overrides = {}) {
  return {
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
    instruction: null,
    takeoverIntent: null,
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
    orchestratorMode: null,
    providerId: null,
    modelId: null,
    teamProfileId: null,
    thinkingDepth: null,
    maxSteps: null,
    runnerTimeoutMs: null,
    allowInactivePluginSuggestions: null,
    permissionMode: null,
    allowHighRiskTools: null,
    allowDestructiveGit: null,
    allowOutsideWorkspaceWrite: null,
    includeSystemPrompt: true,
    includeToolSchemas: true,
    preferLiveContext: true,
    orchestratorPhase: null,
    supervisorLoopMode: null,
    maxSupervisorTurns: null,
    stopOnFirstFailure: null,
    appendStrategy: null,
    loopTurnLimit: 3,
    act: false,
    recordTurn: true,
    verifyAfterAction: false,
    recordEvent: true,
    executionProfile: null,
    pluginProfile: null,
    permissionProfile: null,
    supervisorProfile: null,
    help: command === 'help',
    ...overrides,
    suiteIds: [...(overrides.suiteIds ?? [])],
    observations: [...(overrides.observations ?? [])],
    completedActions: [...(overrides.completedActions ?? [])],
    enabledPluginIds: [...(overrides.enabledPluginIds ?? [])],
    disabledPluginIds: [...(overrides.disabledPluginIds ?? [])],
    pluginConfigRefs: [...(overrides.pluginConfigRefs ?? [])],
    requireHumanConfirmationFor: [...(overrides.requireHumanConfirmationFor ?? [])],
  }
}

function numberInput(input, key, fallback) {
  const value = input[key]
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function nullableNumberInput(input, key) {
  const value = input[key]
  return Number.isFinite(value) ? value : null
}

function createClientOptionsFromToolInput(command, input = {}) {
  return createClientOptions(command, {
    gateway: input.gateway ?? 'app',
    url: input.url ?? null,
    workspaceRoot: input.workspaceRoot ?? input.request?.workspaceRoot ?? null,
    taskId: input.taskId ?? null,
    runId: input.runId ?? null,
    sessionId: input.sessionId ?? null,
    latest: Boolean(input.latest),
    poll: Boolean(input.poll),
    json: true,
    intervalMs: numberInput(input, 'intervalMs', 1_000),
    maxIntervalMs: numberInput(input, 'maxIntervalMs', 5_000),
    pollTimeoutMs: numberInput(input, 'pollTimeoutMs', 600_000),
    requestTimeoutMs: numberInput(input, 'requestTimeoutMs', 120_000),
    afterEventCreatedAt: nullableNumberInput(input, 'afterEventCreatedAt'),
    eventLimit: nullableNumberInput(input, 'eventLimit'),
    runLimit: nullableNumberInput(input, 'runLimit'),
    message: input.message ?? null,
    instruction: input.instruction ?? null,
    takeoverIntent: input.intent ?? input.takeoverIntent ?? null,
    observations: Array.isArray(input.observations) ? input.observations : [],
    completedActions: Array.isArray(input.completedActions) ? input.completedActions : [],
    toolName: input.toolName ?? input.tool ?? null,
    toolArgsJson: input.args ? JSON.stringify(input.args) : null,
    requestedBy: input.requestedBy ?? null,
    orchestratorPhase: input.orchestratorPhase ?? null,
    includeSystemPrompt: input.includeSystemPrompt === false ? false : true,
    includeToolSchemas: input.includeToolSchemas === false ? false : true,
    preferLiveContext: input.preferLiveContext === false ? false : true,
    decision: input.decision ?? null,
    riskLevel: input.riskLevel ?? null,
    approvalId: input.approvalId ?? null,
    target: input.target ?? null,
    reason: input.reason ?? null,
    commitMessage: input.commitMessage ?? null,
    observed: input.observed ?? null,
    actionSummary: input.actionSummary ?? null,
    reasonSummary: input.reasonSummary ?? null,
    result: input.result ?? null,
    nextWatch: input.nextWatch ?? null,
    suiteIds: Array.isArray(input.suiteIds) ? input.suiteIds : [],
    qualityRunId: input.qualityRunId ?? null,
    qualityPolicy: input.qualityPolicy ?? null,
    qualityMode: input.qualityMode === 'all' ? 'all' : 'changed',
    baseRef: input.baseRef ?? null,
    bail: Boolean(input.bail),
    profile: input.profile ?? null,
    allowHighRiskTools: input.allowHighRisk === true ? true : null,
    loopTurnLimit: numberInput(input, 'loopTurnLimit', 3),
    act: Boolean(input.act),
    recordTurn: input.recordTurn === false ? false : true,
    verifyAfterAction: Boolean(input.verifyAfterAction),
    recordEvent: input.recordEvent === false ? false : true,
    executionProfile: input.executionProfile ?? null,
    pluginProfile: input.pluginProfile ?? null,
    permissionProfile: input.permissionProfile ?? null,
    supervisorProfile: input.supervisorProfile ?? null,
  })
}

function optionFlagName(key) {
  return `--${key.replaceAll(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)}`
}

function validateClientOptions(options) {
  if (!['app', 'standalone'].includes(options.gateway)) {
    throw new Error('--gateway must be app or standalone.')
  }

  for (const key of PositiveNumberOptionKeys) {
    if (!Number.isFinite(options[key]) || options[key] <= 0) {
      throw new Error(`${optionFlagName(key)} must be a positive number.`)
    }
  }

  if (
    options.afterEventCreatedAt !== null &&
    (!Number.isFinite(options.afterEventCreatedAt) || options.afterEventCreatedAt < 0)
  ) {
    throw new Error('--after-event-created-at must be a non-negative number.')
  }

  for (const key of NullablePositiveNumberOptionKeys) {
    if (options[key] !== null && (!Number.isFinite(options[key]) || options[key] <= 0)) {
      throw new Error(`${optionFlagName(key)} must be a positive number.`)
    }
  }
}

function resolveGatewayUrl(options) {
  if (options.url) return options.url.replace(/\/+$/, '')
  if (options.gateway === 'standalone') {
    return (process.env.VELAROS_SELF_ITERATION_TASK_GATEWAY_URL ?? DefaultStandaloneGatewayUrl).replace(/\/+$/, '')
  }
  return (process.env.VELAROS_SELF_ITERATION_APP_GATEWAY_URL ?? DefaultAppGatewayUrl).replace(/\/+$/, '')
}

export {
  createClientOptions,
  createClientOptionsFromToolInput,
  DefaultAppGatewayUrl,
  DefaultStandaloneGatewayUrl,
  resolveGatewayUrl,
  validateClientOptions,
}
