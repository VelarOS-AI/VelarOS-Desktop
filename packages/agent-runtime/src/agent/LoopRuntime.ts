import type { ModelMessage } from 'ai'

import { AppError } from '@velaros/core/error'
import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
} from '@velaros/core/types'

import type { AgentRoleResolution } from './RoleTypes'

interface SubAgentOptionsLike {
  toolCategories?: ToolCategoryId[]
  identity?: string
  context?: string
  roleId?: AgentRoleId
  delegation?: AgentDelegationContract
  streamTextDeltas?: boolean
}

interface ResolveSubAgentDelegationArgs {
  task: string
  opts: SubAgentOptionsLike
  parentRoleId: AgentRoleId
}

interface ResolveSubAgentToolScopeArgs {
  delegation: AgentDelegationContract
  roleResolution: Pick<AgentRoleResolution, 'allowedTools' | 'enabledToolCategories' | 'label'>
  getToolNamesForCategories: (categories: ToolCategoryId[]) => string[]
  getAllowedSubAgentTools: (tools?: string[]) => string[]
  getToolCategoryId: (toolName: string) => Nullable<ToolCategoryId>
}

interface SubAgentToolScope {
  allowedTools: string[]
  allowedCategories: ToolCategoryId[]
}

interface SubAgentContextBase {
  log: unknown
  role: {
    id: AgentRoleId
    label: string
    description: string
    nextAllowedRoles: AgentRoleId[]
  }
  listTools(scope?: ToolAvailabilityScope): ToolDescriptor[]
  listToolCategories(scope?: ToolAvailabilityScope): ToolCategoryOverview[]
  getEnabledToolCategories(): ToolCategoryId[]
  getCurrentVisibleToolNames(): string[]
  setCurrentVisibleToolNames(toolNames: string[]): void
  getCurrentVisibleToolSurfaceProfile?(toolName: string): unknown
  setCurrentVisibleToolSurfaceProfiles?(profiles: Record<string, unknown>): void
  query(task: string, opts?: unknown): Promise<string>
}

interface CreateSubAgentContextArgs<TContext extends SubAgentContextBase> {
  parentCtx: TContext
  roleResolution: Pick<AgentRoleResolution, 'id' | 'label' | 'description' | 'nextAllowedRoles'>
  allowedTools: readonly string[]
  allowedCategories: readonly ToolCategoryId[]
  log: TContext['log']
}

interface ResolveSoloLoopToolsArgs {
  configuredTools?: readonly string[]
  roleAllowedTools: readonly string[]
  enabledToolNames: Iterable<string>
}

/** 无显式合约时，从 query 参数构造最小委派合约。 */
function resolveSubAgentDelegation(args: ResolveSubAgentDelegationArgs): AgentDelegationContract {
  if (args.opts.delegation) {
    return args.opts.delegation
  }

  const targetRoleId = args.opts.roleId ?? 'operator'
  return {
    title: args.task.truncate(60),
    objective: args.task,
    targetRoleId,
    authorizedContext: args.opts.context?.trim(),
    authorizedToolCategories: args.opts.toolCategories ?? [],
    expectedOutput: resolveExpectedOutput(targetRoleId),
    canDelegateFurther: false,
    delegatedByRoleId: args.parentRoleId,
    identity: args.opts.identity?.trim() || undefined,
  }
}

/** 把委派合约渲染为子 Agent 的第一条 user 指令。 */
function buildSubAgentInstruction(contract: AgentDelegationContract): string {
  return [
    '这是一项由上游角色委派的固定子任务。',
    '你只能基于下方授权上下文和授权工具分类完成任务，不要自行扩展边界。',
    `目标角色：${contract.targetRoleId}`,
    `期望产出：${contract.expectedOutput}`,
    !contract.authorizedToolCategories.isEmpty
      ? `授权工具分类：${contract.authorizedToolCategories.join(', ')}`
      : '授权工具分类：未额外收缩，使用该角色默认可用能力',
    contract.authorizedContext ? `授权上下文：\n${contract.authorizedContext}` : null,
    `任务：\n${contract.objective}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** 根据委派合约和目标角色收窄子 Agent 的工具及类别边界。 */
function resolveSubAgentToolScope(args: ResolveSubAgentToolScopeArgs): SubAgentToolScope {
  const baseAllowedTools = !args.delegation.authorizedToolCategories.isEmpty
    ? args.getAllowedSubAgentTools(
        args.getToolNamesForCategories(args.delegation.authorizedToolCategories)
      )
    : args.getAllowedSubAgentTools([...args.roleResolution.allowedTools])

  const allowedTools = baseAllowedTools.filter((toolName) =>
    args.roleResolution.allowedTools.includes(toolName)
  )
  if (!args.delegation.authorizedToolCategories.isEmpty && allowedTools.isEmpty) {
    throw new AppError(
      'VALIDATION',
      `目标角色 ${args.roleResolution.label} 当前拿不到请求的工具分类：${args.delegation.authorizedToolCategories.join(', ')}`
    )
  }

  const allowedCategories = args.roleResolution.enabledToolCategories.filter((categoryId) =>
    allowedTools.some((toolName) => args.getToolCategoryId(toolName) === categoryId)
  )

  return { allowedTools, allowedCategories }
}

/**
 * 组装子 Agent 宿主上下文；继承父上下文，但替换角色、工具可见性和 query 边界。
 *
 * 隔离边界约定：
 * - 这里的展开**有意共享持久基底**（workspace/服务/abortSignal 等），并显式覆盖
 *   角色、工具可见性与递归 query。
 * - 易变的 agent 运行态（如 codingSession 追踪器）应由调用方在进入子 loop 前
 *   先行隔离（见 AgentRunner.query 的 forkForSubAgent），不要依赖此处的浅展开来共享。
 *   新增任何「按子 Agent 应当独立」的可变字段时，需在 query 入口处显式处理，
 *   避免静默经由展开被父子共享。
 */
function createSubAgentContext<TContext extends SubAgentContextBase>(
  args: CreateSubAgentContextArgs<TContext>
): TContext {
  const allowedToolSet = new Set(args.allowedTools)
  const allowedCategorySet = new Set(args.allowedCategories)

  return {
    ...args.parentCtx,
    log: args.log,
    role: {
      id: args.roleResolution.id,
      label: args.roleResolution.label,
      description: args.roleResolution.description,
      nextAllowedRoles: [...args.roleResolution.nextAllowedRoles],
    },
    listTools: (scope = 'enabled') => {
      const visible = args.parentCtx.listTools(scope)
      return visible.filter((tool) => allowedToolSet.has(tool.name))
    },
    listToolCategories: (scope = 'enabled') => {
      const visible = args.parentCtx.listToolCategories(scope)
      return visible.filter(
        (category) =>
          allowedCategorySet.has(category.category.id) &&
          category.tools.some((tool) => allowedToolSet.has(tool.name))
      )
    },
    getEnabledToolCategories: () => [...args.allowedCategories],
    getCurrentVisibleToolNames: () => [...args.allowedTools],
    setCurrentVisibleToolNames: () => {
      // 子 Agent 的工具边界由 delegation scope 固定，不能在子上下文内扩大。
    },
    getCurrentVisibleToolSurfaceProfile: (toolName: string) =>
      toNullable(args.parentCtx.getCurrentVisibleToolSurfaceProfile?.(toolName)),
    setCurrentVisibleToolSurfaceProfiles: () => {
      // 子 Agent 的 surface 边界由父上下文实际暴露结果决定。
    },
    dispatchSubAgent: undefined,
    query: async () => {
      throw new AppError('VALIDATION', 'Sub-agent cannot spawn further agents')
    },
  }
}

/** Solo loop 每轮根据 profile 和当前启用类别计算模型实际可见工具。 */
function resolveSoloLoopTools(args: ResolveSoloLoopToolsArgs): string[] {
  const enabledToolNames = new Set(args.enabledToolNames)
  const profileAllowedTools = args.configuredTools
    ? args.configuredTools.filter((toolName) => args.roleAllowedTools.includes(toolName))
    : [...args.roleAllowedTools]

  return profileAllowedTools.filter((toolName) => enabledToolNames.has(toolName))
}

/** 从 assistant 消息里提取纯文本，用于 maxSteps 错误摘要。 */
function extractAssistantText(message?: ModelMessage): string {
  if (!message || message.role !== 'assistant') {
    return ''
  }

  if (isString(message.content)) {
    return message.content
  }

  if (!isArray(message.content)) {
    return ''
  }

  return message.content
    .filter((part): part is { type: 'text'; text: string } => {
      if (!isObject(part) || !isPresent(part)) {
        return false
      }
      const record = part as { type?: unknown; text?: unknown }
      return record.type === 'text' && isString(record.text)
    })
    .map((part) => part.text)
    .join(' ')
}

/** 按角色决定默认期望产出类型。 */
function resolveExpectedOutput(roleId: AgentRoleId): AgentRoleExpectedOutputKind {
  switch (roleId) {
    case 'coder':
      return 'implementation'
    case 'architect':
      return 'plan'
    case 'chat':
      return 'conversation'
    default:
      return 'task-result'
  }
}

export {
  buildSubAgentInstruction,
  createSubAgentContext,
  extractAssistantText,
  resolveSoloLoopTools,
  resolveSubAgentDelegation,
  resolveSubAgentToolScope,
}
export type {
  CreateSubAgentContextArgs,
  ResolveSoloLoopToolsArgs,
  ResolveSubAgentDelegationArgs,
  ResolveSubAgentToolScopeArgs,
  SubAgentContextBase,
  SubAgentOptionsLike,
  SubAgentToolScope,
}
