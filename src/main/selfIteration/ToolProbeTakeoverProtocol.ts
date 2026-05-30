import type {
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorTakeoverActionRoute,
  SelfIterationSupervisorTakeoverIntent,
} from '@shared/types'

const TakeoverActionRouteSpecs: Array<Omit<SelfIterationSupervisorTakeoverActionRoute, 'path'>> = [
  {
    action: 'inspect-runtime-context',
    method: 'POST',
    description: '重新读取内部 AI 的真实/模拟运行时上下文。',
    requiredFields: ['workspaceRoot'],
  },
  {
    action: 'probe-tool',
    method: 'POST',
    description: '按内部 AI 可见工具和权限真实执行一个工具调用。',
    requiredFields: ['workspaceRoot', 'toolName', 'args'],
  },
  {
    action: 'append-message',
    method: 'POST',
    description: '给等待输入的内部 AI 追加消息，或写入下一回合可见的监督事件。',
    requiredFields: ['workspaceRoot', 'message'],
  },
  {
    action: 'provide-approval',
    method: 'POST',
    description: '批准或拒绝内部 AI 正在等待的确认。',
    requiredFields: ['workspaceRoot', 'decision'],
  },
  {
    action: 'run-quality',
    method: 'POST',
    description: '运行模块化质量验证，并把结果写回监督流。',
    requiredFields: ['workspaceRoot', 'status'],
  },
  {
    action: 'set-execution-profile',
    method: 'POST',
    description: '调整下一次内部 AI 执行的模式、模型、思考深度和步数。',
    requiredFields: ['workspaceRoot', 'profile'],
  },
  {
    action: 'set-permission-profile',
    method: 'POST',
    description: '调整本任务后续回合的权限策略。',
    requiredFields: ['workspaceRoot', 'profile'],
  },
  {
    action: 'set-plugin-profile',
    method: 'POST',
    description: '调整本任务后续回合的插件启用状态和配置。',
    requiredFields: ['workspaceRoot', 'profile'],
  },
  {
    action: 'abort-run',
    method: 'POST',
    description: '中断当前内部 AI run。',
    requiredFields: ['runId', 'workspaceRoot'],
  },
]

function normalizeTakeoverIntent(
  value: LooseOptional<SelfIterationSupervisorTakeoverIntent>
): SelfIterationSupervisorTakeoverIntent {
  return value === 'act' ||
    value === 'verify' ||
    value === 'repair' ||
    value === 'promote' ||
    value === 'handoff'
    ? value
    : 'inspect'
}

function buildTakeoverActionRoutes(taskId: string): SelfIterationSupervisorTakeoverActionRoute[] {
  const taskPath = `/tasks/${encodeURIComponent(taskId)}`
  const pathByAction = {
    'abort-run': '/runs/abort',
    'append-message': `${taskPath}/append-message`,
    'inspect-runtime-context': `${taskPath}/runtime-context`,
    'probe-tool': `${taskPath}/tool-probe`,
    'provide-approval': `${taskPath}/approval`,
    'record-supervisor-turn': `${taskPath}/supervisor-turn`,
    'record-supervisor-evaluation': `${taskPath}/supervisor-evaluation`,
    'run-quality': `${taskPath}/quality`,
    'set-execution-profile': `${taskPath}/execution-profile`,
    'set-permission-profile': `${taskPath}/permission-profile`,
    'set-plugin-profile': `${taskPath}/plugin-profile`,
    'takeover-turn': `${taskPath}/takeover-turn`,
  } satisfies Record<SelfIterationSupervisorControlAction, string>

  return TakeoverActionRouteSpecs.map((route) => ({
    ...route,
    path: pathByAction[route.action],
  }))
}

function buildTakeoverProtocol(): string[] {
  return [
    '先读取 runtimeContext，确认内部 AI 当前看到的 system prompt、消息历史、工具清单和权限配置。',
    '如果要验证工具，使用同一 taskId/sessionId/profile 调用 probe-tool；不要只靠静态工具清单。',
    '如果内部 AI 卡住，按需使用 append-message、provide-approval 或 abort-run；每个动作都会进入监督流。',
    '完成一轮观察、决策、动作后，再记录 record-supervisor-turn 或发起下一次 takeover-turn，保证页面和后续外部 AI 能复盘。',
  ]
}

function nextActionsForTakeover(intent: SelfIterationSupervisorTakeoverIntent): string[] {
  const common = [
    '用 actionRoutes 中的接口执行下一步，保持 taskId/sessionId/profile 一致。',
    '执行真实工具前先确认 runtimeContext.allowedTools 与工具 schema，必要时用 probe-tool 做最小参数验证。',
  ]

  switch (intent) {
    case 'act':
      return ['选择一个最小可验证工具动作并通过 probe-tool 执行。', ...common]
    case 'verify':
      return ['运行模块化质量验证或先 probe 相关测试工具，再把结果写回监督流。', ...common]
    case 'repair':
      return ['先定位内部 AI 卡点，再追加修复指令或提交 repair task。', ...common]
    case 'promote':
      return ['确认质量证据通过，记录 supervisor-turn 并交接后续处理。', ...common]
    case 'handoff':
      return ['整理外部 AI 已观察和已执行动作，记录 supervisor-turn 后交接。', ...common]
    default:
      return [
        '先完成内部 AI 视角复盘，再决定 probe-tool、append-message、approval 或 quality。',
        ...common,
      ]
  }
}

export {
  buildTakeoverActionRoutes,
  buildTakeoverProtocol,
  nextActionsForTakeover,
  normalizeTakeoverIntent,
}
