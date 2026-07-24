// 域：子 Agent 派发器的**宿主边界端口**（宪章 §12.2 窄端口注入）。
//
// 派发器本体 host 无关，只认端口不认实现：主 Agent 运行器（query 动词）、系统/聊天配置读取、
// 工作区协作租约、文件式自定义 agent 注册表，以及派发时流经的工具上下文（含沙箱/代码会话）。
// Desktop 在装配处（execution/Runtime.ts）注入具体实现——其 AgentRunner / ConfigService /
// WorkspaceCollaborationCoordinator / ToolContext **结构上满足**这些端口，无需把 Desktop 具体服务
// 拖进内核派发链路。这样 headless / BYOK / web 等宿主可各自注入实现。
import type { ModelMessage } from 'ai'

import type {
  CustomSubAgentDefinition,
  CustomSubAgentDescriptor,
} from '@velaros/core/constants/subAgent'
import type {
  AgentRoleId,
  ChatConfig,
  SubAgentStructuredOutputContract,
  SubAgentUsage,
  SystemConfig,
  TeamModelRouteCategory,
  ThinkingDepth,
  ToolCategoryId,
  ToolExecutionApi,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'

import type { SubAgentRuntimeOverride } from '../../team'
import type { ExecutionEventBus } from '../execution/ExecutionEventBus'

// ─── 配置端口 ─────────────────────────────────────────────────────────────────

/**
 * 配置读取端口。
 *
 * 把派发器对 Desktop ConfigService 的依赖收拢成两个只读投影：系统配置（并发上限 / 团队模型矩阵）
 * 与聊天配置（provider / model / apiKey / baseURL 基线）。Desktop ConfigService 结构上满足。
 */
export interface SubAgentConfigPort {
  readonly systemConfig: SystemConfig
  readonly chatConfig: ChatConfig
}

// ─── 主 Agent 运行器端口 ──────────────────────────────────────────────────────

/**
 * 子 Agent query 时透传给运行器的运行选项。
 *
 * 结构上是 Desktop `SubAgentOptions` 的**派发器实际使用子集**；Desktop AgentRunner.query 的
 * 更宽入参（方法逆变）依然满足本端口。
 */
export interface SubAgentQueryOptions {
  roleId?: AgentRoleId
  toolCategories?: ToolCategoryId[]
  allowedTools?: string[]
  requestToolCategories?: (
    categories: ToolCategoryId[],
    reason: string
  ) => Promise<SubAgentToolCategoryRequestResult>
  runtimeOverride?: SubAgentRuntimeOverride
  events?: ExecutionEventBus
  streamTextDeltas?: boolean
  identity?: string
  contextEpochScope?: string
  context?: string
  softDeadlineAt?: number
  turnCapDisabled?: boolean
  consumeRelayedGuidance?: () => Nullable<string>
  initialHistory?: ModelMessage[]
  onHistoryUpdate?: (history: ModelMessage[]) => void
  workerAbortSignal?: AbortSignal
  structuredOutputContract?: SubAgentStructuredOutputContract
  onStructuredOutput?: (value: unknown) => void
  /** 子 Agent 运行结束时回报本次 token/成本用量汇总（D9 usage 回传）。 */
  onUsage?: (usage: SubAgentUsage) => void
}

/**
 * 主 Agent 运行器端口。
 *
 * 只声明派发器用到的 `query` 动词：一次子 Agent 流式执行并返回最终文本。Desktop 注入其宿主
 * AgentRunner（结构上满足本端口，方法逆变吸收更宽的 ToolContext / SubAgentOptions）。
 */
export interface SubAgentQueryRunner {
  query(
    task: string,
    parentCtx: SubAgentToolContext,
    opts: SubAgentQueryOptions
  ): Promise<string>
}

// ─── 工作区协作端口 ──────────────────────────────────────────────────────────

/** {@link SubAgentWorkspaceCollaborationCoordinator.registerActor} 入参：子 Agent 执行者登记。 */
export interface SubAgentCollaborationActorInput {
  actorId: string
  kind: 'sub-agent'
  rootPath: string
  threadId: string
  model: Nullable<string>
  role: string
  status: 'mutating'
  summary: string
}

/** 协作执行者句柄。 */
export interface SubAgentCollaborationActorHandle {
  actorId: string
  complete(): void
}

/** {@link SubAgentWorkspaceCollaborationCoordinator.withLease} 租约请求。 */
export interface SubAgentCollaborationLeaseRequest {
  actorId: string
  rootPath: string
  resourceKind: 'workspace-mutate'
  operation: string
}

/**
 * 工作区协作端口。
 *
 * 子 Agent 有写作用域时，把它登记进工作区协作账本并在写租约下执行。Desktop 注入
 * WorkspaceCollaborationCoordinator（结构上满足）。
 */
export interface SubAgentWorkspaceCollaborationCoordinator {
  registerActor(input: SubAgentCollaborationActorInput): SubAgentCollaborationActorHandle
  withLease<T>(request: SubAgentCollaborationLeaseRequest, action: () => Promise<T>): Promise<T>
}

// ─── 自定义 agent 注册表端口 ─────────────────────────────────────────────────

/** 文件式自定义子智能体注册表（由 CustomAgentFileStore 实现）。 */
export interface CustomSubAgentRegistry {
  get(id: string): Nullable<CustomSubAgentDefinition>
  listDescriptors(): readonly CustomSubAgentDescriptor[]
}

// ─── 派发输入契约 ────────────────────────────────────────────────────────────

/** dispatch_agent 工具入参（ToolContext 派发入口）。 */
export interface SubAgentDispatchInput {
  agentName?: string
  /** 内置类型 id 或文件式自定义 agent id；由派发器派发时校验。 */
  subagentType?: string
  toolScope?: 'type_default' | 'inherit' | 'custom'
  toolCategories?: ToolCategoryId[]
  prompt: string
  description?: string
  /** 复用已有子 Agent 线程以续跑、查状态或中断。 */
  threadId?: string
  /** sync 表示主链路需要较快收束；真实运行态仍返回可等待 job。async 表示长尾后台任务。 */
  mode?: 'sync' | 'async'
  /** 强制只读子 Agent。 */
  readonly?: boolean
  /** 覆盖子 Agent 模型 id。 */
  model?: string
  /** 覆盖子 Agent reasoning effort（思考力度档）；缺省继承会话 effort。 */
  effort?: ThinkingDepth
  /** 覆盖团队模型路由分类。 */
  routeCategory?: TeamModelRouteCategory
  /** 附加到子 Agent 指令的上下文片段。 */
  attachments?: string[]
  /** 配合 threadId 中断正在运行的子 Agent。 */
  interrupt?: boolean
  /** 结构化输出契约：Workflow 内部使用，dispatch_agent 经 output_schema 参数开放（D3）。 */
  structuredOutputContract?: SubAgentStructuredOutputContract
}

/** 子 Agent 运行中申请扩展工具分类的处理结果。 */
export interface SubAgentToolCategoryRequestResult {
  enabled: boolean
  approved: boolean
  autoApproved?: boolean
  reason?: string
  requestedCategories: ToolCategoryId[]
  enabledCategories: ToolCategoryId[]
  skippedCategories: ToolCategoryId[]
  message: string
}

// ─── 派发流经的工具上下文（含沙箱 / 代码会话） ───────────────────────────────

/** 派发器读取的工作区 API 子面。 */
export interface SubAgentWorkspaceContext {
  getRootPath: () => string
}

/** 派发器读取的代码会话状态快照子面。 */
export interface SubAgentCodingSessionSnapshot {
  hasWorkspaceEdits: boolean
  needsVerificationCommand: boolean
  latestVerificationStatus: Nullable<WorkspaceVerificationStatus>
  activeVerificationFailure: Nullable<{ command: string; issues: string[] }>
}

/** 派发器读取的代码会话 API 子面。 */
export interface SubAgentCodingSession {
  getSnapshot: () => SubAgentCodingSessionSnapshot
  getEnabledToolCategories: () => ToolCategoryId[]
  enableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
}

/** 任务级工作区沙箱模式。 */
export type SubAgentWorkspaceSandboxMode = 'primary' | 'shared-child' | 'isolated-child'

/** 沙箱基线指纹（对齐宿主 WorkspaceSandboxBaseFingerprint 形状）。 */
export interface SubAgentSandboxBaseFingerprint {
  sourceRoot: string
  sourceHead: Nullable<string>
  baseCommit: string
  pathHashes: Record<string, string>
  capturedAt: number
}

/**
 * 任务级工作区沙箱实例。
 *
 * 沙箱在派发器中处于**不变位置**（由 createChildSandbox 产出、又被 writeBackSandbox / cleanupSandbox
 * 消费），故必须与宿主 WorkspaceSandbox **结构等价**（不是可读子集）。派发器仅读取 id / root，其余字段
 * 只做透传；宿主 WorkspaceSandbox 变形时 Desktop 侧 ToolContext→端口 赋值会失配报错，充当漂移哨兵。
 */
export interface SubAgentSandbox {
  id: string
  branchKey: string
  root: string
  sourceRoot: string
  sourceBranch: Nullable<string>
  sessionId: string
  ownerExecutionId: string
  ownerAgentId: Nullable<string>
  ownerTaskId: Nullable<string>
  parentSandboxId: Nullable<string>
  baseCommit: string
  baseFingerprint: SubAgentSandboxBaseFingerprint
  createdAt: number
}

/** 创建子沙箱入参（对齐宿主 WorkspaceSandboxChildInput 形状）。 */
export interface SubAgentSandboxChildInput {
  sourceRoot?: string
  sessionId?: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

/** 沙箱写回校验回调。 */
export type SubAgentSandboxWritebackVerify = (context: {
  changedPaths: string[]
}) => Promise<{ passed: boolean; summary?: string; logs?: string[] }>

/** 沙箱写回结果。 */
export interface SubAgentSandboxWritebackResult {
  status: 'applied' | 'noop' | 'conflict' | 'apply_failed' | 'verification_failed'
  changedPaths: string[]
  conflicts: readonly unknown[]
  verification?: unknown
  errorMessage?: string
}

/** 派发器读取/构造的任务级工作区沙箱作用域子面。 */
export interface SubAgentWorkspaceSandbox {
  mode: SubAgentWorkspaceSandboxMode
  current: SubAgentSandbox
  createChildSandbox: (input: SubAgentSandboxChildInput) => Promise<SubAgentSandbox>
  writeBackSandbox: (
    sandbox: SubAgentSandbox,
    verify?: SubAgentSandboxWritebackVerify
  ) => Promise<SubAgentSandboxWritebackResult>
  cleanupSandbox: (sandbox: SubAgentSandbox) => Promise<void>
}

/**
 * 派发流经的工具上下文端口。
 *
 * 结构上是 Desktop `ToolContext` 的**派发器实际读取/透传子集**：取消信号、会话 id、工作区根、
 * 审批执行通道、代码会话跟踪、任务级沙箱。Desktop 真实 ToolContext（更宽）结构上满足；派发器把它
 * 原样透传给 {@link SubAgentQueryRunner.query}，运行器凭方法逆变吸收更宽的 ToolContext。
 */
export interface SubAgentToolContext {
  abortSignal: AbortSignal
  sessionId: string
  hasWorkspaceRoot: () => boolean
  workspace: SubAgentWorkspaceContext
  codingSession: SubAgentCodingSession
  /** 审批/执行通道；后台查询场景可能为空。 */
  execution: Nullable<ToolExecutionApi>
  /** 当前任务级 workspace sandbox scope；仅宿主与子 Agent 派发器使用。 */
  workspaceSandbox?: SubAgentWorkspaceSandbox
}
