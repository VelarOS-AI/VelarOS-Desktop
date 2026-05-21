import type {
  AiManagerActionRequest,
  AiManagerActionResult,
  AiManagerActor,
  AiManagerCapability,
  AiManagerDirectiveIntent,
  AiManagerDirectiveRequest,
  AiManagerDirectiveResult,
  AiManagerManifest,
  AiManagerTarget,
  SelfIterationSupervisorTakeoverActionRoute,
  SelfIterationSupervisorTakeoverTurnResult,
} from '@shared/types'

const ManagerId = 'velaros-ai-manager'
const DefaultActor: AiManagerActor = {
  id: 'external-ai',
  kind: 'external-ai',
  label: 'External AI Supervisor',
}
const SupportedDirectiveIntents: AiManagerDirectiveIntent[] = [
  'inspect',
  'act',
  'verify',
  'repair',
  'promote',
  'handoff',
  'configure',
  'monitor',
]

const SelfIterationRouteTemplates: SelfIterationSupervisorTakeoverActionRoute[] = [
  {
    action: 'takeover-turn',
    method: 'POST',
    path: '/ai-manager/directives',
    description: '开始一轮可审计的外部/内部 AI 管家接管回合。',
    requiredFields: ['target.taskId', 'instruction'],
  },
  {
    action: 'inspect-runtime-context',
    method: 'POST',
    path: '/ai-manager/actions',
    description: '读取内部 AI 的真实/模拟运行时上下文。',
    requiredFields: ['target.taskId', 'target.workspaceRoot', 'action'],
  },
  {
    action: 'probe-tool',
    method: 'POST',
    path: '/ai-manager/actions',
    description: '按内部 AI 可见工具和权限真实执行一个工具调用。',
    requiredFields: ['target.taskId', 'target.workspaceRoot', 'action', 'params.toolName'],
  },
  {
    action: 'append-message',
    method: 'POST',
    path: '/ai-manager/actions',
    description: '给等待输入的内部 AI 追加消息，或写入下一回合可见的监督事件。',
    requiredFields: ['target.taskId', 'target.workspaceRoot', 'action', 'params.message'],
  },
  {
    action: 'provide-approval',
    method: 'POST',
    path: '/ai-manager/actions',
    description: '批准或拒绝内部 AI 正在等待的确认。',
    requiredFields: ['target.taskId', 'target.workspaceRoot', 'action', 'params.decision'],
  },
  {
    action: 'run-quality',
    method: 'POST',
    path: '/ai-manager/actions',
    description: '运行模块化质量验证，并把结果写回监督流。',
    requiredFields: ['target.taskId', 'target.workspaceRoot', 'action', 'params.status'],
  },
  {
    action: 'request-promotion',
    method: 'POST',
    path: '/ai-manager/actions',
    description: '在质量通过后请求 promotion、handoff 或 reject。',
    requiredFields: ['target.taskId', 'target.workspaceRoot', 'action', 'params.decision'],
  },
  {
    action: 'abort-run',
    method: 'POST',
    path: '/ai-manager/actions',
    description: '中断当前内部 AI run。',
    requiredFields: ['target.workspaceRoot', 'action', 'params.runId'],
  },
]

function nowIso(): string {
  return new Date().toISOString()
}

function createAiManagerDirectiveId(): string {
  return `directive-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function createAiManagerActionId(): string {
  return `action-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeActor(actor: AiManagerDirectiveRequest['actor']): AiManagerActor {
  return {
    ...DefaultActor,
    ...actor,
    id: actor?.id?.trim() || DefaultActor.id,
    kind: actor?.kind ?? DefaultActor.kind,
  }
}

function normalizeIntent(intent: AiManagerDirectiveRequest['intent']): AiManagerDirectiveIntent {
  return intent && SupportedDirectiveIntents.includes(intent) ? intent : 'inspect'
}

function capabilityFor(route: SelfIterationSupervisorTakeoverActionRoute): AiManagerCapability {
  return {
    id: `self-iteration.${route.action}`,
    title: route.action,
    description: route.description,
    backend: 'self-iteration',
    action: route.action,
    targetKinds: ['self-iteration-task'],
    transports: ['app-http', 'local-cli', 'mcp-tool'],
    route,
  }
}

function buildAiManagerManifest(): AiManagerManifest {
  return {
    schemaVersion: 1,
    kind: 'velaros.aiManagerManifest',
    generatedAt: nowIso(),
    managerId: ManagerId,
    title: 'VelarOS AI Manager Control Plane',
    description:
      '统一的 AI 管家控制平面。外部 AI、内部全局管家、语音入口和后台自动循环都应通过同一套 directive/capability 协议管理系统内部 AI。',
    backends: [
      {
        id: 'self-iteration',
        title: 'Self Iteration Backend',
        description: '管理内部开发 Agent、自迭代任务、工具探针、质量验证和 promotion。',
        targetKinds: ['self-iteration-task'],
      },
    ],
    transports: [
      {
        kind: 'app-http',
        description: 'VelarOS 主进程本地 HTTP gateway。',
        entrypoint: '/ai-manager/directives',
      },
      {
        kind: 'local-cli',
        description: '外部 AI 和未来本地管家进程使用的稳定 CLI。',
        entrypoint: 'node scripts/ai-manager/manager-cli.mjs directive',
      },
      {
        kind: 'mcp-tool',
        description: 'MCP-style 工具目录，供外部 AI 工具调用层消费。',
        entrypoint: 'node scripts/self-iteration/task-tools.mjs list --json',
      },
    ],
    capabilities: SelfIterationRouteTemplates.map(capabilityFor),
    policy: {
      auditRequired: true,
      directiveEntryAction: 'takeover-turn',
      defaultActor: DefaultActor,
      supportedIntents: SupportedDirectiveIntents,
    },
  }
}

function targetFromRequest(request: AiManagerDirectiveRequest | AiManagerActionRequest): AiManagerTarget {
  return {
    ...request.target,
    workspaceRoot: request.target.workspaceRoot,
    taskId: request.target.taskId,
    runId: request.target.runId,
    sessionId: request.target.sessionId,
  }
}

function buildAiManagerDirectiveResult(
  request: AiManagerDirectiveRequest,
  takeoverTurn: SelfIterationSupervisorTakeoverTurnResult,
  options: { directiveId?: string } = {}
): AiManagerDirectiveResult {
  return {
    schemaVersion: 1,
    kind: 'velaros.aiManagerDirectiveResult',
    generatedAt: nowIso(),
    directiveId: options.directiveId ?? createAiManagerDirectiveId(),
    managerId: ManagerId,
    backend: 'self-iteration',
    actor: normalizeActor(request.actor),
    target: targetFromRequest(request),
    instruction: request.instruction,
    intent: normalizeIntent(request.intent),
    runtimeContext: takeoverTurn.runtimeContext,
    takeoverTurn,
    actionRoutes: takeoverTurn.actionRoutes,
    nextActions: takeoverTurn.nextActions,
  }
}

function buildAiManagerActionResult(
  request: AiManagerActionRequest,
  payload: {
    actionId: string
    action: AiManagerActionResult['action']
    outputKind: string
    output: unknown
    nextActions: string[]
  }
): AiManagerActionResult {
  return {
    schemaVersion: 1,
    kind: 'velaros.aiManagerActionResult',
    generatedAt: nowIso(),
    actionId: payload.actionId,
    directiveId: toNullable(request.directiveId),
    managerId: ManagerId,
    backend: 'self-iteration',
    actor: normalizeActor(request.actor),
    target: targetFromRequest(request),
    action: payload.action,
    capabilityId: `self-iteration.${payload.action}`,
    status: 'completed',
    outputKind: payload.outputKind,
    output: payload.output,
    nextActions: payload.nextActions,
  }
}

export {
  buildAiManagerActionResult,
  buildAiManagerDirectiveResult,
  buildAiManagerManifest,
  createAiManagerActionId,
  createAiManagerDirectiveId,
  DefaultActor as DefaultAiManagerActor,
  SelfIterationRouteTemplates,
}
