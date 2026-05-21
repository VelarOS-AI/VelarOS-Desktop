import { randomUUID } from 'node:crypto'

import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskMode,
  SelfIterationTaskRequest,
  SelfIterationTaskRunnerDispatch,
  SelfIterationTaskRunPreparation,
  SelfIterationUpdateRunRequest,
} from '@shared/types'

const SupportedTaskModes: SelfIterationTaskMode[] = [
  'analyze',
  'edit',
  'verify',
  'repair',
  'full-loop',
]
const PlannedRunnerModes: SelfIterationTaskMode[] = ['edit', 'repair', 'full-loop']

interface SelfIterationTaskGatewayServicePort {
  createRun(request: SelfIterationCreateRunRequest): SelfIterationRunRecord
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
  updateRun(request: SelfIterationUpdateRunRequest): SelfIterationRunRecord
}

interface PrepareSelfIterationTaskRunOptions {
  taskId?: string
  sessionId?: string
}

function isSupportedTaskMode(mode: SelfIterationTaskMode): boolean {
  return SupportedTaskModes.includes(mode)
}

function qualityCommandFor(policy: SelfIterationTaskRequest['qualityPolicy']): string {
  switch (policy) {
    case 'full':
      return 'node scripts/quality/run.mjs --all'
    case 'focused':
      return 'node scripts/quality/run.mjs --changed --quality-policy focused'
    case 'changed':
      return 'node scripts/quality/run.mjs --changed'
  }
}

function requiresInternalRunner(mode: SelfIterationTaskMode): boolean {
  return PlannedRunnerModes.includes(mode)
}

function buildSelfIterationTaskGatewayPlan(
  request: SelfIterationTaskRequest,
  generatedAt = new Date().toISOString()
): SelfIterationTaskGatewayPlan {
  const supported = isSupportedTaskMode(request.mode)
  const needsRunner = requiresInternalRunner(request.mode)

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskGatewayPlan',
    generatedAt,
    mode: request.mode,
    qualityPolicy: request.qualityPolicy,
    supported,
    status: supported ? 'ready' : 'requires-internal-runner',
    supportedModes: [...SupportedTaskModes],
    plannedRunnerModes: [...PlannedRunnerModes],
    steps: [
      {
        id: 'record-task',
        owner: 'task-gateway-cli',
        status: 'implemented',
        summary:
          'Persist task input, normalized request, gateway plan, result, and latest-task pointer.',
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
        status: needsRunner ? 'planned' : 'not-required',
        summary:
          'Prepare an isolated target worktree and start the target runtime when runtime evidence is needed.',
        method: 'SelfIterationService.startTarget',
        condition:
          'requiredEvidence includes runtime, target-chat, or screenshot; or mode is supervised full-loop',
      },
      {
        id: 'prepare-internal-dispatch',
        owner: 'main-service',
        status: needsRunner ? 'implemented' : 'not-required',
        summary:
          'Build the structured developer-context prompt that the internal AI runner must execute.',
        method: 'SelfIterationTaskGatewayAdapter.buildRunnerDispatch',
      },
      {
        id: 'dispatch-internal-ai',
        owner: 'agent-runtime',
        status: needsRunner ? 'implemented' : 'not-required',
        summary:
          'Dispatch the internal VelarOS AI with the objective, quality context, guardrails, and tool access.',
        method: 'SelfIterationHeadlessRunnerAdapter.execute',
      },
      {
        id: 'collect-target-evidence',
        owner: 'main-service',
        status: needsRunner ? 'planned' : 'not-required',
        summary: 'Collect target runtime, screenshot, console, DOM, and target-chat evidence.',
        method: 'SelfIterationService.inspectTarget / chatWithTarget',
      },
      {
        id: 'quality-gate',
        owner: 'quality-cli',
        status: 'implemented',
        summary: 'Run or reuse the requested quality policy and attach report evidence.',
        command: qualityCommandFor(request.qualityPolicy),
      },
      {
        id: 'promotion-review',
        owner: 'main-service',
        status: request.allowPromotion && needsRunner ? 'planned' : 'not-required',
        summary:
          'Promote the target worktree only after quality gates pass and promotion is explicitly allowed.',
        method: 'SelfIterationService.promoteTarget',
        condition: 'allowPromotion is true, internal runner made changes, and quality gate passed',
      },
    ],
    blockingReasons: supported
      ? []
      : [`Mode "${request.mode}" is not supported by the task gateway.`],
  }
}

function formatEvidenceList(request: SelfIterationTaskRequest): string {
  const evidence = request.requiredEvidence ?? []
  return evidence.length ? evidence.join(', ') : 'diff, tests, quality-report'
}

function formatProfileList(request: SelfIterationTaskRequest): string[] {
  const execution = request.executionProfile
  const plugin = request.pluginProfile
  const permission = request.permissionProfile
  const supervisor = request.supervisorProfile

  return [
    `执行 profile：${execution?.agentMode ?? 'solo'} / maxSteps=${execution?.maxSteps ?? 'default'} / thinking=${execution?.thinkingDepth ?? 'default'}`,
    `模型 profile：provider=${execution?.providerId ?? 'default'} / model=${execution?.modelId ?? 'default'}`,
    `插件 profile：enabled=${plugin?.enabledPluginIds?.join(', ') || 'none'} / disabled=${plugin?.disabledPluginIds?.join(', ') || 'none'} / refs=${plugin?.pluginConfigRefs?.join(', ') || 'none'}`,
    `权限 profile：${permission?.approvalMode ?? 'low-risk-auto'}`,
    `Supervisor profile：${supervisor?.loopMode ?? 'observe-only'} / append=${supervisor?.appendStrategy ?? 'none'}`,
  ]
}

function buildRunnerDispatchPrompt(input: {
  taskId: string
  request: SelfIterationTaskRequest
  runId: Nullable<string>
  sessionId: string
}): string {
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

function buildSelfIterationTaskRunnerDispatch(input: {
  taskId: string
  request: SelfIterationTaskRequest
  runId?: LooseOptional<string>
  sessionId: string
  generatedAt?: string
}): SelfIterationTaskRunnerDispatch {
  const needsRunner = requiresInternalRunner(input.request.mode)
  const generatedAt = input.generatedAt ?? new Date().toISOString()
  const runId = toNullable(input.runId)
  const identity = {
    schemaVersion: 1 as const,
    kind: 'velaros.selfIterationTaskRunnerDispatch' as const,
    generatedAt,
    taskId: input.taskId,
    runId,
    sessionId: input.sessionId,
    status: needsRunner ? ('prepared' as const) : ('not-required' as const),
    developerContext: 'self-iteration-workbench' as const,
  }
  const execution = {
    mode: input.request.mode,
    objective: input.request.objective,
    workspaceRoot: input.request.workspaceRoot,
    qualityPolicy: input.request.qualityPolicy,
    qualityCommand: qualityCommandFor(input.request.qualityPolicy),
    maxRounds: input.request.maxRounds,
    allowPromotion: input.request.allowPromotion,
    requiredEvidence: input.request.requiredEvidence ?? [],
  }
  const profiles = {
    executionProfile: input.request.executionProfile,
    pluginProfile: input.request.pluginProfile,
    permissionProfile: input.request.permissionProfile,
    supervisorProfile: input.request.supervisorProfile,
  }
  const diagnostics = {
    prompt: needsRunner
      ? buildRunnerDispatchPrompt({
          taskId: input.taskId,
          request: input.request,
          runId,
          sessionId: input.sessionId,
        })
      : null,
    blockingReasons: [],
    nextActions: needsRunner
      ? [
          'Execute this dispatch through SelfIterationService.executeTaskRun.',
          'Review runner execution evidence before running the quality gate.',
        ]
      : [],
  }

  return {
    ...identity,
    ...execution,
    ...profiles,
    ...diagnostics,
  }
}

function createSelfIterationTaskId(): string {
  return `self-task-${new Date()
    .toISOString()
    .replaceAll('-', '')
    .replaceAll(':', '')
    .replace(/\.\d+Z$/, 'Z')}-${randomUUID().slice(0, 8)}`
}

function buildContinuationBrief(input: {
  taskId: string
  request: SelfIterationTaskRequest
  plan: SelfIterationTaskGatewayPlan
}): string {
  const blocked = input.plan.blockingReasons[0]
    ? `\nBlocking reasons:\n${input.plan.blockingReasons.map((reason) => `- ${reason}`).join('\n')}`
    : ''

  return [
    `Self-iteration gateway task ${input.taskId}`,
    `Objective: ${input.request.objective}`,
    `Mode: ${input.request.mode}`,
    `Quality policy: ${input.request.qualityPolicy}`,
    `Plan status: ${input.plan.status}`,
    blocked,
  ]
    .filter(Boolean)
    .join('\n')
}

class SelfIterationTaskGatewayAdapter {
  constructor(private readonly selfIterationService: SelfIterationTaskGatewayServicePort) {}

  public buildPlan(request: SelfIterationTaskRequest): SelfIterationTaskGatewayPlan {
    return buildSelfIterationTaskGatewayPlan(request)
  }

  public prepareRun(
    request: SelfIterationTaskRequest,
    options: PrepareSelfIterationTaskRunOptions = {}
  ): SelfIterationTaskRunPreparation {
    const taskId = options.taskId ?? createSelfIterationTaskId()
    const sessionId = options.sessionId ?? `gateway:${taskId}`
    const plan = this.buildPlan(request)
    const run = this.selfIterationService.createRun({
      sessionId,
      workspaceRoot: request.workspaceRoot,
      objective: request.objective,
    })

    this.selfIterationService.appendEvent({
      runId: run.id,
      kind: 'user-command',
      title: 'Gateway task accepted',
      summary: request.objective,
      payload: {
        taskId,
        request,
        plan,
      },
    })

    const blocked = !plan.supported
    const needsRunner = requiresInternalRunner(request.mode)
    const dispatch = buildSelfIterationTaskRunnerDispatch({
      taskId,
      request,
      runId: run.id,
      sessionId,
    })
    const updated = this.selfIterationService.updateRun({
      runId: run.id,
      status: 'paused',
      phase: blocked || needsRunner ? 'plan' : 'verify',
      currentStep: blocked
        ? 'Gateway task cannot be prepared for the requested mode.'
        : needsRunner
          ? 'Internal AI dispatch request prepared; waiting for runner execution.'
          : 'Gateway task recorded and ready for verification handoff.',
      continuationBrief: buildContinuationBrief({ taskId, request, plan }),
    })

    this.selfIterationService.appendEvent({
      runId: run.id,
      kind: 'note',
      title: blocked ? 'Gateway task blocked' : 'Gateway task prepared',
      summary: blocked
        ? 'The requested mode is not supported by the task gateway.'
        : needsRunner
          ? 'The gateway task is ready for internal AI runner execution.'
          : 'The gateway task has a main-process run ledger.',
      payload: {
        taskId,
        planStatus: plan.status,
        blockingReasons: plan.blockingReasons,
        dispatch,
      },
    })

    return {
      taskId,
      status: blocked ? 'blocked' : 'ready',
      run: updated,
      plan,
      dispatch,
      nextActions: blocked
        ? ['Use a supported task mode or update the task gateway mode registry.']
        : dispatch.nextActions,
    }
  }
}

export {
  buildSelfIterationTaskGatewayPlan,
  buildSelfIterationTaskRunnerDispatch,
  createSelfIterationTaskId,
  isSupportedTaskMode,
  SelfIterationTaskGatewayAdapter,
}
export type { PrepareSelfIterationTaskRunOptions, SelfIterationTaskGatewayServicePort }
