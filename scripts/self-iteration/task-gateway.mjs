import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  createRunId,
  findProjectRoot,
  loadQualityConfig,
  toRepoPath,
  writeJsonFile,
} from '../quality/common.mjs'

const TaskArtifactRoot = '.velaros/self-iteration'
const AllowedModes = new Set(['analyze', 'edit', 'verify', 'repair', 'full-loop'])
const SupportedModes = new Set(['analyze', 'verify'])
const PlannedRunnerModes = new Set(['edit', 'repair', 'full-loop'])
const AllowedQualityPolicies = new Set(['changed', 'focused', 'full'])
const AllowedAgentModes = new Set(['solo', 'team'])
const AllowedOrchestratorModes = new Set(['off', 'on'])
const AllowedThinkingDepths = new Set(['fast', 'balanced', 'deep'])
const AllowedPermissionApprovalModes = new Set(['low-risk-auto', 'full-access'])
const AllowedSupervisorLoopModes = new Set(['observe-only', 'supervised-auto-repair', 'full-supervisor'])
const AllowedSupervisorAppendStrategies = new Set([
  'none',
  'on-blocker',
  'on-drift',
  'on-quality-failure',
])
const AllowedEvidenceKinds = new Set([
  'diff',
  'tests',
  'runtime',
  'target-chat',
  'screenshot',
  'docs',
  'log',
  'quality-report',
])

function readJsonFile(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'))
}

function parseTaskArgs(argv) {
  const options = {
    command: 'run',
    file: null,
    taskId: null,
    output: null,
    json: false,
    full: false,
    help: false,
  }

  let index = 0
  if (argv[0] && !argv[0].startsWith('--')) {
    options.command = argv[0]
    index = 1
  }

  for (; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--full') {
      options.full = true
    } else if (arg === '--file') {
      options.file = argv[++index]
    } else if (arg.startsWith('--file=')) {
      options.file = arg.slice('--file='.length)
    } else if (arg === '--task-id') {
      options.taskId = argv[++index]
    } else if (arg.startsWith('--task-id=')) {
      options.taskId = arg.slice('--task-id='.length)
    } else if (arg === '--output') {
      options.output = argv[++index]
    } else if (arg.startsWith('--output=')) {
      options.output = arg.slice('--output='.length)
    } else {
      throw new Error(`Unknown self-iteration task argument: ${arg}`)
    }
  }

  if (!['dispatch', 'run', 'status', 'plan'].includes(options.command)) {
    throw new Error('Expected command "dispatch", "run", "status", or "plan".')
  }

  return options
}

function printHelp() {
  console.info('Usage:')
  console.info(
    '  node scripts/self-iteration/task-gateway.mjs run --file <template-or-request.json> [--json] [--output <path>]'
  )
  console.info(
    '  node scripts/self-iteration/task-gateway.mjs dispatch --file <template-or-request.json> [--json] [--output <path>]'
  )
  console.info('  node scripts/self-iteration/task-gateway.mjs status [--task-id <id>] [--full] [--json]')
  console.info('  node scripts/self-iteration/task-gateway.mjs plan --file <template-or-request.json> [--json] [--output <path>]')
  console.info('')
  console.info(
    'The current gateway records a task, reads quality evidence, and returns SelfIterationTaskResult.'
  )
  console.info('It does not start an internal AI edit/repair loop yet.')
}

function qualityCommandFor(policy) {
  if (policy === 'full') return 'node scripts/quality/run.mjs --all'
  if (policy === 'focused') return 'node scripts/quality/run.mjs --changed --quality-policy focused'
  return 'node scripts/quality/run.mjs --changed'
}

function requireString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`SelfIterationTaskRequest.${field} must be a non-empty string.`)
  }
}

function requireInteger(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`SelfIterationTaskRequest.${field} must be an integer between ${min} and ${max}.`)
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requireOptionalStringArray(value, field) {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    throw new Error(`SelfIterationTaskRequest.${field} must be an array.`)
  }

  const seen = new Set()
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new Error(`SelfIterationTaskRequest.${field} must contain non-empty strings.`)
    }
    if (seen.has(entry)) {
      throw new Error(`Duplicate SelfIterationTaskRequest.${field} entry: ${entry}.`)
    }
    seen.add(entry)
  }
}

function requireOptionalInteger(value, field, min, max) {
  if (value === undefined) return
  requireInteger(value, field, min, max)
}

function normalizeWorkspaceRoot(rootDir, workspaceRoot) {
  return resolve(rootDir, workspaceRoot)
}

function validateExecutionProfile(profile) {
  if (profile === undefined) return
  if (!isPlainObject(profile)) {
    throw new Error('SelfIterationTaskRequest.executionProfile must be an object.')
  }
  if (!AllowedAgentModes.has(profile.agentMode)) {
    throw new Error(
      `SelfIterationTaskRequest.executionProfile.agentMode must be one of ${[...AllowedAgentModes].join(', ')}.`
    )
  }
  if (
    profile.orchestratorMode !== undefined &&
    !AllowedOrchestratorModes.has(profile.orchestratorMode)
  ) {
    throw new Error(
      `SelfIterationTaskRequest.executionProfile.orchestratorMode must be one of ${[...AllowedOrchestratorModes].join(', ')}.`
    )
  }
  if (profile.providerId !== undefined) requireString(profile.providerId, 'executionProfile.providerId')
  if (profile.modelId !== undefined) requireString(profile.modelId, 'executionProfile.modelId')
  if (profile.teamProfileId !== undefined) requireString(profile.teamProfileId, 'executionProfile.teamProfileId')
  if (profile.thinkingDepth !== undefined && !AllowedThinkingDepths.has(profile.thinkingDepth)) {
    throw new Error(
      `SelfIterationTaskRequest.executionProfile.thinkingDepth must be one of ${[...AllowedThinkingDepths].join(', ')}.`
    )
  }
  requireOptionalInteger(profile.maxSteps, 'executionProfile.maxSteps', 1, 200)
  requireOptionalInteger(profile.maxRounds, 'executionProfile.maxRounds', 1, 20)
  requireOptionalInteger(profile.timeoutMs, 'executionProfile.timeoutMs', 1, 86_400_000)
}

function validatePluginProfile(profile) {
  if (profile === undefined) return
  if (!isPlainObject(profile)) {
    throw new Error('SelfIterationTaskRequest.pluginProfile must be an object.')
  }
  requireOptionalStringArray(profile.enabledPluginIds, 'pluginProfile.enabledPluginIds')
  requireOptionalStringArray(profile.disabledPluginIds, 'pluginProfile.disabledPluginIds')
  requireOptionalStringArray(profile.pluginConfigRefs, 'pluginProfile.pluginConfigRefs')
  if (
    profile.allowInactivePluginSuggestions !== undefined &&
    typeof profile.allowInactivePluginSuggestions !== 'boolean'
  ) {
    throw new Error('SelfIterationTaskRequest.pluginProfile.allowInactivePluginSuggestions must be a boolean.')
  }
}

function validatePermissionProfile(profile) {
  if (profile === undefined) return
  if (!isPlainObject(profile)) {
    throw new Error('SelfIterationTaskRequest.permissionProfile must be an object.')
  }
  if (!AllowedPermissionApprovalModes.has(profile.approvalMode)) {
    throw new Error(
      `SelfIterationTaskRequest.permissionProfile.approvalMode must be one of ${[...AllowedPermissionApprovalModes].join(', ')}.`
    )
  }
  for (const key of ['allowHighRiskTools', 'allowDestructiveGit', 'allowOutsideWorkspaceWrite']) {
    if (profile[key] !== undefined && typeof profile[key] !== 'boolean') {
      throw new Error(`SelfIterationTaskRequest.permissionProfile.${key} must be a boolean.`)
    }
  }
  requireOptionalStringArray(profile.requireHumanConfirmationFor, 'permissionProfile.requireHumanConfirmationFor')
}

function validateSupervisorProfile(profile) {
  if (profile === undefined) return
  if (!isPlainObject(profile)) {
    throw new Error('SelfIterationTaskRequest.supervisorProfile must be an object.')
  }
  if (!AllowedSupervisorLoopModes.has(profile.loopMode)) {
    throw new Error(
      `SelfIterationTaskRequest.supervisorProfile.loopMode must be one of ${[...AllowedSupervisorLoopModes].join(', ')}.`
    )
  }
  requireOptionalInteger(profile.maxSupervisorTurns, 'supervisorProfile.maxSupervisorTurns', 1, 100)
  if (profile.stopOnFirstFailure !== undefined && typeof profile.stopOnFirstFailure !== 'boolean') {
    throw new Error('SelfIterationTaskRequest.supervisorProfile.stopOnFirstFailure must be a boolean.')
  }
  if (
    profile.appendStrategy !== undefined &&
    !AllowedSupervisorAppendStrategies.has(profile.appendStrategy)
  ) {
    throw new Error(
      `SelfIterationTaskRequest.supervisorProfile.appendStrategy must be one of ${[...AllowedSupervisorAppendStrategies].join(', ')}.`
    )
  }
}

function validateTaskRequest(rootDir, request) {
  if (!isPlainObject(request)) {
    throw new Error('Task input must contain a SelfIterationTaskRequest object.')
  }

  requireString(request.objective, 'objective')
  requireString(request.workspaceRoot, 'workspaceRoot')
  requireInteger(request.maxRounds, 'maxRounds', 1, 20)

  if (!AllowedModes.has(request.mode)) {
    throw new Error(`SelfIterationTaskRequest.mode must be one of ${[...AllowedModes].join(', ')}.`)
  }

  if (!AllowedQualityPolicies.has(request.qualityPolicy)) {
    throw new Error(
      `SelfIterationTaskRequest.qualityPolicy must be one of ${[...AllowedQualityPolicies].join(', ')}.`
    )
  }

  if (typeof request.allowPromotion !== 'boolean') {
    throw new Error('SelfIterationTaskRequest.allowPromotion must be a boolean.')
  }

  if (request.targetBranch !== undefined) {
    requireString(request.targetBranch, 'targetBranch')
  }

  if (request.requiredEvidence !== undefined) {
    if (!Array.isArray(request.requiredEvidence)) {
      throw new Error('SelfIterationTaskRequest.requiredEvidence must be an array.')
    }

    const seen = new Set()
    for (const kind of request.requiredEvidence) {
      if (!AllowedEvidenceKinds.has(kind)) {
        throw new Error(`Unknown required evidence kind: ${kind}.`)
      }
      if (seen.has(kind)) {
        throw new Error(`Duplicate required evidence kind: ${kind}.`)
      }
      seen.add(kind)
    }
  }

  const resolvedWorkspaceRoot = normalizeWorkspaceRoot(rootDir, request.workspaceRoot)
  if (resolvedWorkspaceRoot !== rootDir) {
    throw new Error('SelfIterationTaskRequest.workspaceRoot must resolve to the current project root.')
  }

  validateExecutionProfile(request.executionProfile)
  validatePluginProfile(request.pluginProfile)
  validatePermissionProfile(request.permissionProfile)
  validateSupervisorProfile(request.supervisorProfile)
}

function normalizeTaskInput(rootDir, options) {
  if (!options.file) {
    throw new Error('Task run requires --file <template-or-request.json>.')
  }

  const inputPath = resolve(rootDir, options.file)
  if (!existsSync(inputPath)) {
    throw new Error(`Task input file does not exist: ${inputPath}`)
  }

  const input = readJsonFile(inputPath)
  const isTemplate = input.kind === 'velaros.selfIterationTaskTemplate'
  const rawRequest = isTemplate ? input.request : input
  const request =
    rawRequest && typeof rawRequest === 'object' && !Array.isArray(rawRequest)
      ? {
          ...rawRequest,
          workspaceRoot:
            typeof rawRequest.workspaceRoot === 'string'
              ? normalizeWorkspaceRoot(rootDir, rawRequest.workspaceRoot)
              : rawRequest.workspaceRoot,
        }
      : rawRequest
  validateTaskRequest(rootDir, request)

  return {
    input,
    inputPath,
    inputRepoPath: toRepoPath(rootDir, inputPath),
    isTemplate,
    request,
    source: isTemplate ? input.source ?? null : null,
    qualityContext: isTemplate ? input.qualityContext ?? null : null,
    guardrails: isTemplate ? input.guardrails ?? [] : [],
  }
}

function buildAdapterPlan(request) {
  const supported = SupportedModes.has(request.mode)
  const requiresInternalRunner = PlannedRunnerModes.has(request.mode)
  const qualityCommand = qualityCommandFor(request.qualityPolicy)

  const steps = [
    {
      id: 'record-task',
      owner: 'task-gateway-cli',
      status: 'implemented',
      summary: 'Persist task input, normalized request, gateway plan, result, and latest-task pointer.',
    },
    {
      id: 'read-quality-evidence',
      owner: 'quality-cli',
      status: 'implemented',
      summary: 'Read the source quality run from the template or latest quality run pointer.',
      command: 'node scripts/quality/status.mjs --json',
    },
    {
      id: 'create-self-iteration-run',
      owner: 'main-service',
      status: 'implemented',
      summary: 'Create or attach a SelfIterationRunRecord in the main-process ledger.',
      method: 'SelfIterationService.createRun',
    },
    {
      id: 'start-target-worktree',
      owner: 'main-service',
      status: requiresInternalRunner ? 'planned' : 'not-required',
      summary: 'Prepare an isolated target worktree and start the target runtime when runtime evidence is needed.',
      method: 'SelfIterationService.startTarget',
      condition: 'requiredEvidence includes runtime, target-chat, or screenshot; or mode is supervised full-loop',
    },
    {
      id: 'prepare-internal-dispatch',
      owner: 'main-service',
      status: requiresInternalRunner ? 'implemented' : 'not-required',
      summary: 'Build the structured developer-context prompt that the internal AI runner must execute.',
      method: 'SelfIterationTaskGatewayAdapter.buildRunnerDispatch',
    },
    {
      id: 'dispatch-internal-ai',
      owner: 'agent-runtime',
      status: requiresInternalRunner ? 'planned' : 'not-required',
      summary: 'Dispatch the internal VelarOS AI with the objective, quality context, guardrails, and tool access.',
      method: 'self-iteration workbench loop',
    },
    {
      id: 'collect-target-evidence',
      owner: 'main-service',
      status: requiresInternalRunner ? 'planned' : 'not-required',
      summary: 'Collect target runtime, screenshot, console, DOM, and target-chat evidence.',
      method: 'SelfIterationService.inspectTarget / chatWithTarget',
    },
    {
      id: 'quality-gate',
      owner: 'quality-cli',
      status: 'implemented',
      summary: 'Run or reuse the requested quality policy and attach report evidence.',
      command: qualityCommand,
    },
    {
      id: 'promotion-review',
      owner: 'main-service',
      status: request.allowPromotion && requiresInternalRunner ? 'planned' : 'not-required',
      summary: 'Promote the target worktree only after quality gates pass and promotion is explicitly allowed.',
      method: 'SelfIterationService.promoteTarget',
      condition: 'allowPromotion is true, internal runner made changes, and quality gate passed',
    },
  ]

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskGatewayPlan',
    generatedAt: new Date().toISOString(),
    mode: request.mode,
    qualityPolicy: request.qualityPolicy,
    supported,
    status: supported ? 'ready' : 'requires-internal-runner',
    supportedModes: [...SupportedModes],
    plannedRunnerModes: [...PlannedRunnerModes],
    steps,
    blockingReasons: supported
      ? []
      : [
          `Mode "${request.mode}" requires the app IPC internal AI runner.`,
          'The CLI/HTTP gateway can create a dispatch artifact, but cannot execute autonomous code edits outside the app process.',
        ],
  }
}

function formatEvidenceList(request) {
  const evidence = request.requiredEvidence ?? []
  return evidence.length ? evidence.join(', ') : 'diff, tests, quality-report'
}

function formatProfileList(request) {
  const execution = request.executionProfile
  const plugin = request.pluginProfile
  const permission = request.permissionProfile
  const supervisor = request.supervisorProfile

  return [
    `执行 profile：${execution?.agentMode ?? 'solo'} / orchestrator=${execution?.orchestratorMode ?? 'off'} / maxSteps=${execution?.maxSteps ?? 'default'} / thinking=${execution?.thinkingDepth ?? 'default'}`,
    `模型 profile：provider=${execution?.providerId ?? 'default'} / model=${execution?.modelId ?? 'default'}`,
    `插件 profile：enabled=${plugin?.enabledPluginIds?.join(', ') || 'none'} / disabled=${plugin?.disabledPluginIds?.join(', ') || 'none'} / refs=${plugin?.pluginConfigRefs?.join(', ') || 'none'}`,
    `权限 profile：${permission?.approvalMode ?? 'low-risk-auto'}`,
    `Supervisor profile：${supervisor?.loopMode ?? 'observe-only'} / append=${supervisor?.appendStrategy ?? 'none'}`,
  ]
}

function buildRunnerDispatchPrompt(input) {
  const qualityCommand = qualityCommandFor(input.request.qualityPolicy)

  return [
    '[Self Lab / 外部任务网关]',
    `任务 ID：${input.taskId}`,
    `运行账本：${input.runId ?? '尚未创建'}`,
    `宿主会话：${input.sessionId}`,
    `模式：${input.request.mode}`,
    `目标：${input.request.objective}`,
    `源工作区：${input.request.workspaceRoot}`,
    `质量策略：${input.request.qualityPolicy}`,
    `必需证据：${formatEvidenceList(input.request)}`,
    `最大轮次：${input.request.maxRounds}`,
    `允许 promotion：${input.request.allowPromotion ? 'yes' : 'no'}`,
    ...formatProfileList(input.request),
    '',
    '执行契约：',
    '0. 本任务由外部 AI / 开发者监督下发；你只执行当前目标并产出证据，不要自行调度下一轮任务或自行 promotion。',
    '1. 先读取项目文档、当前 git diff 和相关文件，再制定最小实现步骤。',
    '2. 修改必须保持在当前自我迭代上下文内；不要执行破坏性 git 命令。',
    '3. 需要运行时、截图或 target-chat 证据时，才启动 self-iteration target；默认使用隔离 worktree。',
    `4. 收尾前运行质量门禁：${qualityCommand}。如果失败，保留失败证据并继续修复到通过或明确阻塞。`,
    '5. 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。',
    '6. 如果遇到权限、缺少凭据、测试环境不可用或需求不清，停止并把阻塞写入 run ledger。',
    input.request.allowPromotion
      ? '7. 只有质量门禁通过且证据完整时，才请求 promotion review。'
      : '7. 本任务不允许自动 promotion；完成后只提交证据和下一步建议。',
  ].join('\n')
}

function buildRunnerDispatch(taskId, request, sessionId, runId = null) {
  const requiresInternalRunner = PlannedRunnerModes.has(request.mode)
  const blockingReason =
    'CLI/HTTP gateway can prepare this dispatch, but execution must happen inside the VelarOS app IPC runner.'

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskRunnerDispatch',
    generatedAt: new Date().toISOString(),
    taskId,
    runId,
    sessionId,
    status: requiresInternalRunner ? 'prepared' : 'not-required',
    developerContext: 'self-iteration-workbench',
    mode: request.mode,
    objective: request.objective,
    workspaceRoot: request.workspaceRoot,
    qualityPolicy: request.qualityPolicy,
    qualityCommand: qualityCommandFor(request.qualityPolicy),
    maxRounds: request.maxRounds,
    allowPromotion: request.allowPromotion,
    requiredEvidence: request.requiredEvidence ?? [],
    executionProfile: request.executionProfile,
    pluginProfile: request.pluginProfile,
    permissionProfile: request.permissionProfile,
    supervisorProfile: request.supervisorProfile,
    prompt: requiresInternalRunner
      ? buildRunnerDispatchPrompt({
          taskId,
          request,
          runId,
          sessionId,
        })
      : null,
    blockingReasons: requiresInternalRunner ? [blockingReason] : [],
    nextActions: requiresInternalRunner
      ? [
          'Submit this dispatch through selfIteration.executeSelfIterationTaskRun inside the VelarOS app.',
          'Keep edit, repair, and full-loop CLI tasks blocked until runner execution evidence is returned to the external supervisor.',
        ]
      : [],
  }
}

function resolveQualityRunPath(rootDir, config, source) {
  if (source?.runJsonPath) {
    const runJsonPath = resolve(rootDir, source.runJsonPath)
    if (existsSync(runJsonPath)) return runJsonPath
  }

  const latestPath = resolve(rootDir, config.artifactRoot, 'latest.json')
  if (!existsSync(latestPath)) return null

  const latest = readJsonFile(latestPath)
  if (!latest.runJsonPath) return null

  const runJsonPath = resolve(rootDir, latest.runJsonPath)
  return existsSync(runJsonPath) ? runJsonPath : null
}

function readQualityRun(rootDir, config, source) {
  const runJsonPath = resolveQualityRunPath(rootDir, config, source)
  if (!runJsonPath) return null

  return {
    run: readJsonFile(runJsonPath),
    runJsonPath,
    runJsonRepoPath: toRepoPath(rootDir, runJsonPath),
  }
}

function evidenceStatus(status) {
  if (status === 'passed') return 'passed'
  if (status === 'failed') return 'failed'
  return 'info'
}

function buildTaskStatus(request, qualityRun) {
  if (!SupportedModes.has(request.mode)) return 'blocked'
  if (!qualityRun) return 'blocked'
  return qualityRun.run.status === 'passed' ? 'passed' : 'failed'
}

function buildFailureSummary(request, status, qualityRun) {
  if (!SupportedModes.has(request.mode)) {
    return `SelfIterationTaskGateway CLI prepared a runner dispatch for mode "${request.mode}", but execution must happen inside the VelarOS app IPC runner.`
  }

  if (!qualityRun) {
    return 'No quality run was available. Run node scripts/quality/run.mjs --changed before submitting a self-iteration task.'
  }

  if (status === 'failed') {
    const category = qualityRun.run.qualityAssessment?.primaryFailureCategory ?? 'unknown'
    const failedSuites =
      qualityRun.run.qualityAssessment?.failedSuites?.map((suite) => suite.id).join(', ') ||
      'none'
    return `Quality evidence is not passing. Primary category: ${category}; failed suites: ${failedSuites}.`
  }

  return undefined
}

function buildNextActions(request, status, qualityRun) {
  const actions = []

  if (!SupportedModes.has(request.mode)) {
    actions.push('Submit runner-dispatch.json through selfIteration.executeSelfIterationTaskRun inside the VelarOS app.')
    actions.push('Use node scripts/self-iteration/task-gateway.mjs dispatch to inspect the prepared internal AI prompt before execution.')
  }

  if (!qualityRun) {
    actions.push('Run node scripts/quality/run.mjs --changed to create a quality evidence baseline.')
  }

  for (const action of qualityRun?.run.qualityAssessment?.nextActions ?? []) {
    actions.push(action)
  }

  if (status === 'failed' && actions.length === 0) {
    actions.push('Open node scripts/quality/explain.mjs and inspect the failed suite logs before retrying.')
  }

  return [...new Set(actions)]
}

function mapQualityFailureCategory(category) {
  switch (category) {
    case 'test':
      return 'test-failure'
    case 'architecture':
    case 'migration':
    case 'typecheck':
      return 'implementation-failure'
    case 'command':
    case 'runner':
      return 'tool-failure'
    case 'timeout':
      return 'runtime-issue'
    case 'documentation':
      return 'documentation-gap'
    case 'bail':
    case 'dependency':
    case 'skipped':
      return 'quality-evidence-missing'
    default:
      return 'unknown'
  }
}

function buildTaskEvaluation(task, status, qualityRun, generatedAt, nextActions) {
  const signals = [
    `task.status=${status}`,
    `task.mode=${task.request.mode}`,
    `gateway.supported=${task.adapterPlan.supported}`,
    `runner.dispatchStatus=${task.runnerDispatch.status}`,
  ]

  if (!SupportedModes.has(task.request.mode)) {
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskEvaluation',
      generatedAt,
      taskId: task.taskId,
      runId: task.runnerDispatch.runId ?? null,
      outcome: 'blocked',
      primaryCategory: 'internal-runner-failure',
      confidence: 'high',
      summary: `Mode "${task.request.mode}" requires the VelarOS app IPC internal AI runner; the CLI/HTTP gateway only prepared the dispatch.`,
      signals,
      nextActions,
    }
  }

  if (!qualityRun) {
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskEvaluation',
      generatedAt,
      taskId: task.taskId,
      runId: task.runnerDispatch.runId ?? null,
      outcome: 'blocked',
      primaryCategory: 'quality-evidence-missing',
      confidence: 'high',
      summary: 'No quality evidence was available for this external AI task.',
      signals: [...signals, 'quality.status=missing'],
      nextActions,
    }
  }

  const qualityStatus = qualityRun.run.status ?? 'unknown'
  const primaryFailureCategory =
    qualityRun.run.qualityAssessment?.primaryFailureCategory ?? 'unknown'
  const qualitySignals = [
    ...signals,
    `quality.runId=${qualityRun.run.runId ?? 'unknown'}`,
    `quality.status=${qualityStatus}`,
  ]

  if (qualityStatus === 'passed') {
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskEvaluation',
      generatedAt,
      taskId: task.taskId,
      runId: task.runnerDispatch.runId ?? null,
      outcome: 'passed',
      primaryCategory: 'none',
      confidence: 'high',
      summary: `Quality gate passed for ${qualityRun.run.runId ?? 'the selected run'}.`,
      signals: qualitySignals,
      nextActions,
    }
  }

  const primaryCategory = mapQualityFailureCategory(primaryFailureCategory)
  const failedSuites =
    qualityRun.run.qualityAssessment?.failedSuites?.map((suite) => suite.id).join(', ') || 'none'

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskEvaluation',
    generatedAt,
    taskId: task.taskId,
    runId: task.runnerDispatch.runId ?? null,
    outcome: 'needs-repair',
    primaryCategory,
    confidence: primaryCategory === 'unknown' ? 'medium' : 'high',
    summary: `Quality gate is ${qualityStatus}; primary category: ${primaryFailureCategory}; failed suites: ${failedSuites}.`,
    signals: [
      ...qualitySignals,
      `quality.primaryFailureCategory=${primaryFailureCategory}`,
      `quality.failedSuites=${failedSuites}`,
    ],
    nextActions,
  }
}

function buildTaskRunnerReference(task) {
  const runId = task.runnerDispatch.runId ?? null
  return {
    sessionId: task.runnerDispatch.sessionId,
    runId,
    dispatchStatus: task.runnerDispatch.status,
    executionStatus: null,
    observeScope: 'workspace',
    taskStatusCommand: `node scripts/self-iteration/task-gateway.mjs status --task-id ${task.taskId} --full --json`,
    appIpcMethod: 'selfIteration.executeSelfIterationTaskRun',
    abortIpcMethod: 'selfIteration.abortSelfIterationRun',
    abortRunRequest: runId
      ? {
          runId,
          workspaceRoot: task.request.workspaceRoot,
          reason: `External AI requested abort for task ${task.taskId}.`,
          requestedBy: 'external-ai',
          stopTarget: true,
          forceTarget: false,
        }
      : null,
    ledgerSnapshotRequest: {
      sessionId: task.runnerDispatch.sessionId,
      workspaceRoot: task.request.workspaceRoot,
      runId,
      scope: 'workspace',
    },
  }
}

function buildTaskResult(rootDir, taskDir, task, qualityRun, startedAt) {
  const completedAt = new Date().toISOString()
  const status = buildTaskStatus(task.request, qualityRun)
  const taskRepoDir = toRepoPath(rootDir, taskDir)
  const qualityRunIds = qualityRun?.run?.runId ? [qualityRun.run.runId] : []
  const changedFiles =
    qualityRun?.run?.selection?.changedFiles ?? task.qualityContext?.changedFiles ?? []

  const evidence = [
    {
      kind: 'log',
      status: 'info',
      summary: 'Task request was recorded by the local SelfIterationTaskGateway CLI.',
      path: `${taskRepoDir}/task.json`,
      createdAt: completedAt,
      metadata: {
        adapterPlanPath: `${taskRepoDir}/adapter-plan.json`,
        runnerDispatchPath: `${taskRepoDir}/runner-dispatch.json`,
        requestedMode: task.request.mode,
        supported: task.adapterPlan.supported,
        dispatchStatus: task.runnerDispatch.status,
      },
    },
  ]

  if (qualityRun) {
    evidence.push({
      kind: 'quality-report',
      status: evidenceStatus(qualityRun.run.status),
      summary: `Quality run ${qualityRun.run.runId} is ${qualityRun.run.status}.`,
      path: qualityRun.runJsonRepoPath,
      createdAt: completedAt,
      metadata: {
        requiredSuites: qualityRun.run.selection?.requiredSuites ?? [],
        riskLevel: qualityRun.run.selection?.riskLevel ?? null,
        testSummary: qualityRun.run.testSummary ?? null,
      },
    })
  }

  const failureSummary = buildFailureSummary(task.request, status, qualityRun)
  const nextActions = buildNextActions(task.request, status, qualityRun)
  const evaluation = buildTaskEvaluation(task, status, qualityRun, completedAt, nextActions)

  return {
    taskId: task.taskId,
    status,
    runner: buildTaskRunnerReference(task),
    changedFiles,
    qualityRunIds,
    evidence,
    evaluation,
    ...(failureSummary ? { failureSummary } : {}),
    nextActions: evaluation.nextActions,
    startedAt,
    completedAt,
    promotion: {
      requested: task.request.allowPromotion,
      completed: false,
      requiresHostRestart: false,
    },
  }
}

function buildRunLedger(rootDir, taskDir, task, result, qualityRun) {
  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskRun',
    taskId: task.taskId,
    status: result.status,
    createdAt: result.startedAt,
    completedAt: result.completedAt,
    gateway: {
      implementedInternalAiRunner: false,
      supportedModes: [...SupportedModes],
      plannedRunnerModes: [...PlannedRunnerModes],
      requestedMode: task.request.mode,
    },
    adapterPlan: task.adapterPlan,
    runnerDispatch: task.runnerDispatch,
    input: {
      path: task.inputRepoPath,
      kind: task.isTemplate ? 'velaros.selfIterationTaskTemplate' : 'SelfIterationTaskRequest',
    },
    source: task.source,
    request: task.request,
    qualityContext: task.qualityContext,
    guardrails: task.guardrails,
    qualityEvidence: qualityRun
      ? {
          runId: qualityRun.run.runId,
          status: qualityRun.run.status,
          runJsonPath: qualityRun.runJsonRepoPath,
          summaryPath: qualityRun.run.artifacts?.summary ?? null,
          htmlPath: qualityRun.run.artifacts?.html ?? null,
        }
      : null,
    evaluation: result.evaluation,
    result,
    artifacts: {
      inputJson: toRepoPath(rootDir, resolve(taskDir, 'input.json')),
      taskJson: toRepoPath(rootDir, resolve(taskDir, 'task.json')),
      requestJson: toRepoPath(rootDir, resolve(taskDir, 'request.json')),
      adapterPlanJson: toRepoPath(rootDir, resolve(taskDir, 'adapter-plan.json')),
      runnerDispatchJson: toRepoPath(rootDir, resolve(taskDir, 'runner-dispatch.json')),
      resultJson: toRepoPath(rootDir, resolve(taskDir, 'result.json')),
      appExecutionJson: null,
      runnerExecutionJson: null,
      qualityEvidenceJson: null,
      evaluationJson: null,
    },
  }
}

function writeLatestTaskPointer(rootDir, ledger) {
  const latestPath = resolve(rootDir, TaskArtifactRoot, 'latest-task.json')
  writeJsonFile(latestPath, {
    schemaVersion: 1,
    taskId: ledger.taskId,
    status: ledger.status,
    createdAt: ledger.createdAt,
    completedAt: ledger.completedAt,
    requestMode: ledger.request.mode,
    objective: ledger.request.objective,
    profiles: {
      execution: ledger.request.executionProfile ?? null,
      plugin: ledger.request.pluginProfile ?? null,
      permission: ledger.request.permissionProfile ?? null,
      supervisor: ledger.request.supervisorProfile ?? null,
    },
    runner: ledger.result.runner,
    evaluation: {
      outcome: ledger.result.evaluation.outcome,
      primaryCategory: ledger.result.evaluation.primaryCategory,
      confidence: ledger.result.evaluation.confidence,
    },
    taskJsonPath: ledger.artifacts.taskJson,
    resultJsonPath: ledger.artifacts.resultJson,
  })
}

async function runTask(rootDir, config, options) {
  const startedAt = new Date().toISOString()
  const normalized = normalizeTaskInput(rootDir, options)
  const taskId = createRunId('self-task')
  const taskDir = resolve(rootDir, TaskArtifactRoot, 'tasks', taskId)
  const sessionId = `gateway:${taskId}`
  const task = {
    ...normalized,
    taskId,
    adapterPlan: buildAdapterPlan(normalized.request),
    runnerDispatch: buildRunnerDispatch(taskId, normalized.request, sessionId),
  }
  const qualityRun = readQualityRun(rootDir, config, task.source)
  const result = buildTaskResult(rootDir, taskDir, task, qualityRun, startedAt)
  const ledger = buildRunLedger(rootDir, taskDir, task, result, qualityRun)

  writeJsonFile(resolve(taskDir, 'input.json'), task.input)
  writeJsonFile(resolve(taskDir, 'request.json'), task.request)
  writeJsonFile(resolve(taskDir, 'adapter-plan.json'), task.adapterPlan)
  writeJsonFile(resolve(taskDir, 'runner-dispatch.json'), task.runnerDispatch)
  writeJsonFile(resolve(taskDir, 'result.json'), result)
  writeJsonFile(resolve(taskDir, 'task.json'), ledger)
  writeLatestTaskPointer(rootDir, ledger)

  if (options.output) {
    writeJsonFile(resolve(rootDir, options.output), result)
  }

  return { result, ledger }
}

function buildPlan(rootDir, options) {
  const normalized = normalizeTaskInput(rootDir, options)
  return buildAdapterPlan(normalized.request)
}

function buildDispatch(rootDir, options) {
  const normalized = normalizeTaskInput(rootDir, options)
  const taskId = createRunId('self-task-dispatch')
  return buildRunnerDispatch(taskId, normalized.request, `gateway:${taskId}`)
}

function resolveTaskLedgerPath(rootDir, options) {
  if (options.taskId) {
    return resolve(rootDir, TaskArtifactRoot, 'tasks', options.taskId, 'task.json')
  }

  const latestPath = resolve(rootDir, TaskArtifactRoot, 'latest-task.json')
  if (!existsSync(latestPath)) return null

  const latest = readJsonFile(latestPath)
  return latest.taskJsonPath ? resolve(rootDir, latest.taskJsonPath) : null
}

function readTaskStatus(rootDir, options) {
  const ledgerPath = resolveTaskLedgerPath(rootDir, options)
  if (!ledgerPath || !existsSync(ledgerPath)) {
    throw new Error('No self-iteration task found. Run node scripts/self-iteration/task-gateway.mjs run first.')
  }

  return readJsonFile(ledgerPath)
}

function buildTaskStatusEnvelope(ledger) {
  const artifacts = ledger.artifacts
  const qualityEvidence = ledger.qualityEvidence

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskStatus',
    generatedAt: new Date().toISOString(),
    taskId: ledger.taskId,
    status: ledger.result.status,
    request: ledger.request,
    runner: ledger.result.runner,
    result: ledger.result,
    evaluation: ledger.result.evaluation,
    qualityEvidence,
    artifacts: {
      inputJson: artifacts.inputJson,
      taskJson: artifacts.taskJson,
      requestJson: artifacts.requestJson,
      adapterPlanJson: artifacts.adapterPlanJson,
      runnerDispatchJson: artifacts.runnerDispatchJson,
      resultJson: artifacts.resultJson,
      appExecutionJson: artifacts.appExecutionJson ?? null,
      runnerExecutionJson: artifacts.runnerExecutionJson ?? null,
      qualityEvidenceJson: artifacts.qualityEvidenceJson ?? null,
      evaluationJson: artifacts.evaluationJson ?? null,
      qualityRunJson: qualityEvidence?.runJsonPath ?? null,
      qualitySummary: qualityEvidence?.summaryPath ?? null,
      qualityHtml: qualityEvidence?.htmlPath ?? null,
    },
    nextActions: ledger.result.nextActions,
  }
}

function printTextResult(result, ledger = null) {
  console.info(`Self-iteration task: ${result.taskId}`)
  console.info(`Status: ${result.status}`)
  console.info(`Mode: ${ledger?.request?.mode ?? 'unknown'}`)
  console.info(`Runner session: ${result.runner.sessionId}`)
  console.info(`Runner run: ${result.runner.runId ?? 'not-created'}`)
  console.info(`Runner dispatch: ${result.runner.dispatchStatus}`)
  console.info(
    `Evaluation: ${result.evaluation.outcome} / ${result.evaluation.primaryCategory} (${result.evaluation.confidence})`
  )
  console.info(`Quality runs: ${result.qualityRunIds.length ? result.qualityRunIds.join(', ') : 'none'}`)

  if (result.failureSummary) {
    console.info(`Failure: ${result.failureSummary}`)
  }

  if (result.nextActions.length) {
    console.info('Next actions:')
    for (const action of result.nextActions) {
      console.info(`- ${action}`)
    }
  } else {
    console.info('Next actions: none')
  }

  const resultPath = ledger?.artifacts?.resultJson
  if (resultPath) {
    console.info(`Result JSON: ${resultPath}`)
  }
}

const rootDir = findProjectRoot()
const options = parseTaskArgs(process.argv.slice(2))

if (options.help) {
  printHelp()
  process.exit(0)
}

const config = await loadQualityConfig(rootDir)

if (options.command === 'dispatch') {
  const dispatch = buildDispatch(rootDir, options)
  if (options.output) {
    writeJsonFile(resolve(rootDir, options.output), dispatch)
    console.info(`Wrote ${options.output}`)
  } else if (options.json) {
    console.info(JSON.stringify(dispatch, null, 2))
  } else {
    console.info(`Self-iteration runner dispatch: ${dispatch.status}`)
    console.info(`Mode: ${dispatch.mode}`)
    console.info(`Developer context: ${dispatch.developerContext}`)
    console.info(`Quality command: ${dispatch.qualityCommand}`)
    if (dispatch.prompt) {
      console.info('')
      console.info(dispatch.prompt)
    }
  }
} else if (options.command === 'run') {
  const { result, ledger } = await runTask(rootDir, config, options)
  if (options.json) {
    console.info(JSON.stringify(result, null, 2))
  } else {
    printTextResult(result, ledger)
  }
} else if (options.command === 'plan') {
  const plan = buildPlan(rootDir, options)
  if (options.output) {
    writeJsonFile(resolve(rootDir, options.output), plan)
    console.info(`Wrote ${options.output}`)
  } else if (options.json) {
    console.info(JSON.stringify(plan, null, 2))
  } else {
    console.info(`Self-iteration gateway plan: ${plan.status}`)
    console.info(`Mode: ${plan.mode}`)
    console.info(`Supported: ${plan.supported ? 'yes' : 'no'}`)
    if (plan.blockingReasons.length) {
      console.info('Blocking reasons:')
      for (const reason of plan.blockingReasons) {
        console.info(`- ${reason}`)
      }
    }
    console.info('Steps:')
    for (const step of plan.steps) {
      console.info(`- ${step.id} [${step.status}]: ${step.summary}`)
    }
  }
} else {
  const ledger = readTaskStatus(rootDir, options)
  const status = buildTaskStatusEnvelope(ledger)
  if (options.json) {
    console.info(JSON.stringify(options.full ? status : ledger.result, null, 2))
  } else if (options.full) {
    printTextResult(status.result, ledger)
    console.info(`Task JSON: ${status.artifacts.taskJson}`)
    if (status.artifacts.qualitySummary) {
      console.info(`Quality summary: ${status.artifacts.qualitySummary}`)
    }
  } else {
    printTextResult(ledger.result, ledger)
  }
}
