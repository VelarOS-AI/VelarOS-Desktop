// 域：主 Agent 运行器族的**宿主边界端口**（宪章 §12.2 窄端口注入，仿 kernel/dispatch/host-ports 模板）。
//
// 主运行器本体 host 无关，只认端口不认实现：配置读取、会话上下文快照、系统/工作区域服务、工作区
// 沙箱与写回、工具注册表、浏览器运行时、子 Agent 派发器、工具上下文构建器、Crew 运行时与浏览器租约
// 工厂，以及运行流经的工具上下文（含沙箱/代码会话）。Desktop 在装配处（execution/Runtime.ts）注入
// 具体实现——其 ConfigService / ChatStateStore / SystemDomainService / WorkspaceRootService /
// WorkspaceDomainService / WorkspaceKernelRegistry / ToolContextBuilder / WorkspaceCrewRuntime 等
// **结构上满足**这些端口，方法逆变吸收更宽的 ToolContext / 具体服务面。这样 headless / BYOK / web 等
// 宿主可各自注入实现，运行器不把 Desktop 具体服务拖进内核。
import type { ComputerSidecarManager } from '@velaros/computer-runtime'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  AgentConfig,
  AgentDeveloperContext,
  AgentSurfaceId,
  AgentWorkflowDefinition,
  AgentWorkflowRunResult,
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
  BrowserSiteContext,
  ChatConfig,
  ChatContextEvidenceRecord,
  ChatPromptFeatureId,
  ChatWorkspaceCrewDebugSnapshotChangedEvent,
  SessionLineageContext,
  SystemConfig,
  ToolCategoryId,
  ToolExecutionApi,
} from '@velaros/core/types'

import type { SubAgentDispatchInput } from '../../kernel/dispatch/host-ports'
import type { ExecutionEventBus } from '../../kernel/execution/ExecutionEventBus'
import type { CodingSessionSnapshot } from '../../reminders'
import type { RuntimePromptFeaturePolicy } from '../../tools'
import type {
  AgentRunRecord,
  CrewDebugSnapshot,
  WorkspaceCrewDebugScope,
  WorkspaceCrewPresenceSnapshot,
  WorkspaceEnvelope,
  WorkspaceEnvelopeResult,
  WorkspaceInstance,
} from '../../workspace-crew'
import type {
  CodingSessionToolCategoryToolNames,
  CodingSessionToolContext,
} from '../CodingSessionTracker'
import type { PrimaryAgentProfile } from '../PrimaryAgentProfile'
import type { QueryLoopSubAgentOptions } from '../QueryLoop'
import type { QueryLoopToolContext } from '../QueryLoop'
import type { SoloLoopToolContext } from '../SoloLoop'

// ─── 沙箱句柄与作用域端口 ────────────────────────────────────────────────────

/** 运行器读取的宿主执行沙箱实例子面。 */
export interface RunnerHostExecutionSandbox {
  id: string
  sessionId: string
}

/** 运行器读取的工作区沙箱实例子面。 */
export interface RunnerWorkspaceSandbox {
  id: string
  root: string
  sourceRoot: string
  sessionId: string
}

/** 创建宿主子沙箱入参。 */
export interface RunnerHostSandboxChildInput {
  sessionId?: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

/** 创建工作区子沙箱入参。 */
export interface RunnerWorkspaceSandboxChildInput {
  sourceRoot?: string
  sessionId?: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

/** 沙箱写回校验回调（宿主实现）。 */
export type RunnerWorkspaceWritebackVerify = (context: {
  changedPaths: string[]
}) => Promise<{ passed: boolean; summary?: string; logs?: string[] }>

/** 沙箱写回结果。 */
export interface RunnerWorkspaceWritebackResult {
  status: 'applied' | 'noop' | 'conflict' | 'apply_failed' | 'verification_failed'
  changedPaths: string[]
  conflicts: readonly unknown[]
  verification?: unknown
  errorMessage?: string
}

/**
 * 任务级工作区沙箱作用域（宿主内部使用，不作为模型工具暴露）。方法签名（非箭头属性）令 Desktop
 * 具体 api（更宽的 WorkspaceSandbox 句柄）经方法双变满足本端口。
 */
export interface RunnerToolWorkspaceSandboxApi {
  mode: 'primary' | 'shared-child' | 'isolated-child'
  current: RunnerWorkspaceSandbox
  createChildSandbox(input: RunnerWorkspaceSandboxChildInput): Promise<RunnerWorkspaceSandbox>
  writeBackSandbox(
    sandbox: RunnerWorkspaceSandbox,
    verify?: RunnerWorkspaceWritebackVerify
  ): Promise<RunnerWorkspaceWritebackResult>
  cleanupSandbox(sandbox: RunnerWorkspaceSandbox): Promise<void>
}

/** 任务级宿主/系统命令沙箱作用域。 */
export interface RunnerToolHostSandboxApi {
  current: RunnerHostExecutionSandbox
  createChildSandbox(input: RunnerHostSandboxChildInput): Promise<RunnerHostExecutionSandbox>
  cleanupSandbox(sandbox: RunnerHostExecutionSandbox): Promise<void>
}

// ─── 沙箱生命周期服务端口 ────────────────────────────────────────────────────

/** 宿主执行沙箱生命周期服务。 */
export interface RunnerHostExecutionSandboxService {
  createSandbox(input: {
    sessionId: string
    ownerExecutionId: string
    ownerAgentId?: LooseOptional<string>
    ownerTaskId?: LooseOptional<string>
    parentSandboxId?: LooseOptional<string>
  }): Promise<RunnerHostExecutionSandbox>
  cleanupSandbox(sandbox: RunnerHostExecutionSandbox): Promise<void>
}

/** Git worktree 工作区沙箱生命周期服务。 */
export interface RunnerWorkspaceSandboxService {
  createSandbox(input: {
    sourceRoot: string
    sessionId: string
    ownerExecutionId: string
    ownerAgentId?: LooseOptional<string>
    ownerTaskId?: LooseOptional<string>
    parentSandboxId?: LooseOptional<string>
  }): Promise<RunnerWorkspaceSandbox>
  cleanupSandbox(sandbox: RunnerWorkspaceSandbox): Promise<void>
}

/**
 * 序列化沙箱写回协调器。verify 收口为不透明 object（运行器产出后原样透传，Desktop 的富 context
 * 回调经此避开嵌套函数逆变；实际 verify 类型见 {@link RunnerWorkspaceWritebackVerify}）。
 */
export interface RunnerWorkspaceWritebackCoordinator {
  writeBack(input: {
    sandbox: RunnerWorkspaceSandbox
    verify?: object
  }): Promise<RunnerWorkspaceWritebackResult>
}

// ─── 域服务端口（宪章 §12.2 点名六件套） ──────────────────────────────────────

/** 配置读取端口：系统配置 + 聊天配置两投影。Desktop ConfigService 结构上满足。 */
export interface RunnerConfigService {
  readonly systemConfig: SystemConfig
  readonly chatConfig: ChatConfig
}

/** 会话上下文快照（evidence ledger + context view 存在性）。 */
export interface RunnerSessionContextSnapshot {
  evidenceLedger: readonly ChatContextEvidenceRecord[]
  contextView: unknown
}

/** 会话 manifest / evidence ledger 读取端口。Desktop ChatStateStore 结构上满足。 */
export interface RunnerChatStateStore {
  loadSessionContextSnapshot(sessionId: string): Promise<RunnerSessionContextSnapshot>
}

/**
 * 系统领域服务端口：运行器只透传给工具上下文构建器与 Crew 协调器，不直接调用其方法，故收口为
 * 不透明 `object`（非 weak type，Desktop 具体 SystemDomainService 无摩擦满足；运行器不读其内部）。
 */
export type RunnerSystemDomainService = object

/** 工作区领域服务端口：纯透传（同上）。 */
export type RunnerWorkspaceDomainService = object

/** 工作区内核实例注册表端口：纯透传（同上）。 */
export type RunnerWorkspaceKernelRegistry = object

/**
 * 记忆 / 知识领域服务端口：运行器只透传给工具上下文构建器与 Crew 协调器（记忆经三端口接入，
 * kernel 对 @velaros/memory 零 import，宪章 §7）。故收口为不透明 object，运行器不读其内部。
 */
export type RunnerMemoryDomainService = object
export type RunnerKnowledgeDomainService = object

/** 工作区根 / 浏览器站点上下文服务端口。 */
export interface RunnerWorkspaceRootService {
  runWithSessionContext<T>(sessionId: string, action: () => Promise<T>): Promise<T>
  runWithSandboxRoot<T>(sessionId: string, root: string, action: () => Promise<T>): Promise<T>
  isBrowserModeActive(sessionId: string): boolean
  bindCurrentAgentSurface(agentSurfaceId: AgentSurfaceId): void
  hasActiveProjectRoot(sessionId: string): boolean
  getActiveRootPath(sessionId: string): Nullable<string>
  getExecutionRootPath(sessionId: string): string
  getBrowserSiteContext(sessionId: string): Nullable<BrowserSiteContext>
  listRoots(sessionId: string): readonly RunnerWorkspaceRootEntry[]
}

/** listRoots 返回的工作区根投影（运行器读取的子面）。 */
export interface RunnerWorkspaceRootEntry {
  path: string
  source: string
  active: boolean
}

// ─── 工具注册表 / 浏览器运行时 / 子 Agent 派发器端口 ─────────────────────────

/** 工具注册表端口：运行器只读工具名清单。 */
export interface RunnerToolRegistry {
  readonly names: string[]
}

/**
 * 浏览器运行时端口：Crew 后台 lane 预览与租约用到的可选动词。运行器把它整体透传给工具上下文，
 * Desktop `ToolBrowserRuntimeApi`（更宽）经方法逆变满足。
 */
export interface RunnerBrowserRuntime {
  capturePreviewFrame?(
    sessionId: string,
    browserContext: BrowserSiteContext,
    options: { maxWidth?: number; quality?: number }
  ): Promise<BrowserPagePreviewFrame>
  startPreviewFrameStream?(
    sessionId: string,
    browserContext: BrowserSiteContext,
    options: { maxWidth?: number; quality?: number },
    onEvent: (event: BrowserPagePreviewStreamEvent) => void
  ): Promise<void>
  stopPreviewFrameStream?(sessionId: string): Promise<void>
  waitForUserActivityIdle?(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<{ waited: boolean; waitedMs: number }>
  withModelAction?<T>(sessionId: string, action: () => Promise<T>): Promise<T>
  launchBackgroundBrowserPage?(
    sessionId: string,
    browserContext: BrowserSiteContext,
    options: Record<string, never>,
    abortSignal: AbortSignal
  ): Promise<unknown>
}

/** 子 Agent 派发器端口：运行器只用 dispatch 与 clearExecution 两动词。 */
export interface RunnerSubAgentDispatcher<TToolContext extends RunnerToolContext> {
  dispatch(request: {
    input: SubAgentDispatchInput
    parentCtx: TToolContext
    events: ExecutionEventBus
    config: AgentConfig
  }): Promise<string>
  clearExecution(executionKey: string): void
}

// ─── 代码会话策略端口（桌面策略注入基类追踪器） ──────────────────────────────

/**
 * 桌面编码会话策略束：提示词特性↔工具分类映射、内核外部触达冷却、路径归一化。
 * 运行器把它注入基类 {@link CodingSessionTracker}，替代原桌面子类硬编码——保持逐字节等价行为。
 */
export interface RunnerCodingSessionPolicyBundle {
  promptFeaturePolicy: RuntimePromptFeaturePolicy
  toolCategoryToolNames: CodingSessionToolCategoryToolNames
  workspaceKernelExternalTouchCooldownMs: number
  normalizeWorkspaceRelativePath: (raw: string) => LooseOptional<string>
}

// ─── 运行流经的工具上下文端口 ────────────────────────────────────────────────

/** 运行器透传给子 Agent query 的运行选项（QueryLoop 面）。 */
export type RunnerSubAgentOptions = QueryLoopSubAgentOptions<ExecutionEventBus>

/** 内核后台 job 输出/等待/取消动词（工具上下文透传，运行器不直接调用）。 */
export type RunnerReadBackgroundJobOutput = (input: {
  jobId: string
  mode: 'incremental' | 'snapshot'
}) => Promise<unknown>
export type RunnerWaitBackgroundJobs = (input: {
  jobIds?: readonly string[]
  timeoutMs?: number
}) => Promise<unknown>
export type RunnerCancelBackgroundJob = (input: { jobId: string }) => Promise<unknown>

/**
 * 工具上下文里代码会话追踪器的**运行器额外读取面**：与 SoloLoop/QueryLoop 已声明的成员经交叉合并。
 * `forkForSubAgent` 用多态 `this` 返回同一 codingSession 类型，令 query 派生子上下文保形。
 */
export interface RunnerContextCodingSession {
  getActiveWorkspaceSpace: () => WorkspaceSpaceKind
  getSnapshot: () => CodingSessionSnapshot
  mergeSnapshot?: (snapshot: CodingSessionSnapshot) => void
  forkForSubAgent?: () => this
  hasPromptFeatureAccess: (feature: ChatPromptFeatureId) => boolean
}

/**
 * 运行流经的工具上下文端口。
 *
 * 结构上是 Desktop `ToolContext` 的**运行器实际读取/透传子集**，叠在 SoloLoop/QueryLoop 工具上下文
 * 约束之上（令注入的循环 `SoloStreamLoop<TCtx>` / `QueryLoop<TCtx>` 保形），并补齐运行器直接读取的
 * 沙箱作用域、代码会话额外动词、会话血缘等字段。Desktop 真实 ToolContext（更宽）结构上满足。
 */
export type RunnerToolContext = SoloLoopToolContext &
  QueryLoopToolContext & {
    sessionId: string
    proposalMode: boolean
    agentSurfaceId?: LooseOptional<AgentSurfaceId>
    developerContext?: LooseOptional<AgentDeveloperContext>
    sessionLineage?: LooseOptional<SessionLineageContext>
    execution?: LooseOptional<ToolExecutionApi>
    hostSandbox?: RunnerToolHostSandboxApi
    workspaceSandbox?: RunnerToolWorkspaceSandboxApi
    codingSession: RunnerContextCodingSession
    readBackgroundJobOutput?: RunnerReadBackgroundJobOutput
    waitBackgroundJobs?: RunnerWaitBackgroundJobs
    cancelBackgroundJob?: RunnerCancelBackgroundJob
  }

/**
 * 工具上下文构建器端口：把域服务、权限、会话状态、角色状态包装成一个工具上下文。
 * Desktop `ToolContextBuilder.buildToolContext` 结构上满足（返回更宽 ToolContext，入参更宽经逆变吸收）。
 */
export interface RunnerToolContextBuilder<TToolContext extends RunnerToolContext> {
  buildToolContext(args: RunnerBuildToolContextArgs): TToolContext
}

/**
 * {@link RunnerToolContextBuilder.buildToolContext} 入参（运行器实际填充面）。
 *
 * 字段以「Desktop `BuildToolContextArgs` 结构上满足本端口」为约束设计：`config` 放宽为
 * `Partial<AgentConfig>`（Desktop 的 Pick&Partial 子集可赋值），回调字段用方法签名（双变）吸收
 * 更窄的 Desktop 回调，透传域服务用品牌 opaque 让 Desktop 具体服务无摩擦满足。
 */
export interface RunnerBuildToolContextArgs {
  abortController: AbortController
  config: Partial<AgentConfig>
  // 运行器只把追踪器透传给构建器（不读其内部），收口为不透明 object，令 glue 层单向收窄成立。
  codingSession: object
  sessionContext?: {
    evidenceLedger?: readonly ChatContextEvidenceRecord[]
    contextViewActive?: boolean
  }
  roleState: {
    getAllowedToolNames: () => string[]
    getEnabledToolCategories: () => ToolCategoryId[]
    getResolution: () => ReturnType<PrimaryAgentProfile['resolve']>
  }
  disabledToolNames: string[]
  memoryDomainService: RunnerMemoryDomainService
  knowledgeDomainService: RunnerKnowledgeDomainService
  systemDomainService: RunnerSystemDomainService
  workspaceRootService: RunnerWorkspaceRootService
  workspaceDomainService: RunnerWorkspaceDomainService
  workspaceKernelRegistry: RunnerWorkspaceKernelRegistry
  workspaceSandbox?: RunnerToolWorkspaceSandboxApi
  hostSandbox?: RunnerToolHostSandboxApi
  browserRuntime?: RunnerBrowserRuntime
  workspaceCrewBrowserLease?: RunnerWorkspaceCrewBrowserLeaseToolGate
  computerRuntime?: ComputerSidecarManager
  execution?: LooseOptional<ToolExecutionApi>
  events?: ExecutionEventBus
  workspaceCrew?: RunnerWorkspaceCrewToolContext
  query(task: string, opts?: RunnerSubAgentOptions): Promise<string>
  dispatchSubAgent?(input: SubAgentDispatchInput): Promise<string>
  runAgentWorkflow?(input: AgentWorkflowDefinition): Promise<AgentWorkflowRunResult>
  readBackgroundJobOutput?: RunnerReadBackgroundJobOutput
  waitBackgroundJobs?: RunnerWaitBackgroundJobs
  cancelBackgroundJob?: RunnerCancelBackgroundJob
}

/**
 * 构建工具上下文时传入的代码会话追踪器。基类 {@link CodingSessionTracker} 结构上满足；类型放宽为
 * 运行器实际调用面，避免把 Desktop 的具体子类拖进契约。
 */
export type CodingSessionTrackerLike = RunnerContextCodingSession & {
  enableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  enableToolNames: (toolNames: string[], reason?: string) => string[]
  getBudgetOverrideToolNames: () => string[]
  getBudgetOverrideToolCategories: () => ToolCategoryId[]
  getSessionApprovedToolCategories: () => ToolCategoryId[]
  attachToolContext: (toolContext: CodingSessionToolContext) => void
}

// ─── Crew 运行时与浏览器租约工厂端口 ─────────────────────────────────────────

/** Crew 委托执行入参（运行器读取子面）。 */
export interface RunnerWorkspaceCrewDelegateExecutionInput {
  envelope: WorkspaceEnvelope
  sourceInstance: WorkspaceInstance
  targetInstance: WorkspaceInstance
  laneSourceSessionId: string
  workspaceRoot: Nullable<string>
  abortSignal: AbortSignal
}

/** Crew browser lane 资源仲裁入口（构建工具上下文时注入）。 */
export interface RunnerWorkspaceCrewBrowserLeaseToolGate {
  runPageAction: <T>(args: {
    browserSessionId: string
    browserContext: BrowserSiteContext
    abortSignal: AbortSignal
    needsCookieCapability?: boolean
    action: () => Promise<T>
  }) => Promise<T>
}

/** createToolContext 返回的 Crew 工具上下文：运行器整体透传给构建器，不读内部字段，收口为 object。 */
export type RunnerWorkspaceCrewToolContext = object

/** Crew 实例注册表子面（运行器读取）。 */
export interface RunnerWorkspaceCrewRegistry {
  listInstancesByCrew(parentCrewSessionId: string): readonly WorkspaceInstance[]
  getInstance(instanceId: string): LooseOptional<WorkspaceInstance>
}

/** Crew 实例登记入参（运行器填充子面）。 */
export interface RunnerWorkspaceCrewInstanceRegistration {
  parentCrewSessionId: string
  instanceId: string
  label: string
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  runKind: 'principal' | 'background'
  title: string
}

/**
 * Crew 运行时端口（session 级长生命周期）。Desktop `WorkspaceCrewRuntime` 结构上满足。
 */
export interface RunnerWorkspaceCrewRuntime {
  readonly registry: RunnerWorkspaceCrewRegistry
  setExecutionBridge(bridge: {
    runDelegate(input: RunnerWorkspaceCrewDelegateExecutionInput): Promise<WorkspaceEnvelopeResult>
  }): void
  registerInstance(input: RunnerWorkspaceCrewInstanceRegistration): void
  cancelInstance(instanceId: string, reason?: string): WorkspaceEnvelopeResult[]
  retryEnvelope(envelopeId: string, options: { reason: string }): Promise<WorkspaceEnvelopeResult>
  reconcileOrphanLanes(parentCrewSessionId: string, reason?: string): AgentRunRecord[]
  dispose(): void
  buildPresenceSnapshot(parentCrewSessionId: string): WorkspaceCrewPresenceSnapshot
  buildDebugSnapshot(
    parentCrewSessionId: string,
    selectedScope: WorkspaceCrewDebugScope
  ): CrewDebugSnapshot
  createToolContext(instanceId: string, principal: boolean): RunnerWorkspaceCrewToolContext
}

/** Crew 运行时工厂端口。Desktop 注入 `(options) => new WorkspaceCrewRuntime(options)`。 */
export type RunnerWorkspaceCrewRuntimeFactory = (options: {
  workspaceRootService: RunnerWorkspaceRootService
  onDebugEvent: (event: {
    eventId: string
    parentCrewSessionId: string
    instanceId: string
    runId: Nullable<string>
    envelopeId: Nullable<string>
    sequence: number
    kind: string
  }) => void
}) => RunnerWorkspaceCrewRuntime

/** Crew browser lane 租约请求（运行器填充子面）。 */
export interface RunnerWorkspaceCrewBrowserLeaseRequest {
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  driverKind: 'external' | 'foreground'
  background: boolean
  waitForUserIdle: boolean
  needsCookieCapability?: boolean
  abortSignal: AbortSignal
}

/** Crew browser 租约句柄。 */
export interface RunnerWorkspaceCrewBrowserLeaseHandle {
  release: () => void
  runWithModelAction: <T>(action: () => Promise<T>) => Promise<T>
}

/** Crew browser 租约快照（leases 元素宽容为 object，与 CrewDebugSnapshot.leaseSnapshot 保形）。 */
export interface RunnerWorkspaceCrewBrowserLeaseCoordinatorSnapshot {
  foregroundLease: Nullable<object>
  externalLeases: readonly object[]
  foregroundYieldRequests: readonly object[]
}

/** Crew browser 租约仲裁器端口。Desktop `WorkspaceCrewBrowserLeaseCoordinator` 结构上满足。 */
export interface RunnerWorkspaceCrewBrowserLeaseCoordinator {
  buildSnapshot(): RunnerWorkspaceCrewBrowserLeaseCoordinatorSnapshot
  acquireBrowserLease(
    request: RunnerWorkspaceCrewBrowserLeaseRequest
  ): Promise<RunnerWorkspaceCrewBrowserLeaseHandle>
  requestForegroundYield(input: {
    parentCrewSessionId: string
    instanceId: string
    laneSourceSessionId: string
    reason: string
  }): void
}

/** Crew browser 租约仲裁器工厂端口。 */
export type RunnerWorkspaceCrewBrowserLeaseCoordinatorFactory = (options: {
  activityCoordinator: {
    waitForUserIdle: (
      sessionId: string,
      abortSignal?: AbortSignal
    ) => Promise<{ waited: boolean; waitedMs: number }>
    withModelAction: <T>(sessionId: string, action: () => Promise<T>) => Promise<T>
  }
}) => RunnerWorkspaceCrewBrowserLeaseCoordinator

// 运行器 crew 快照广播回调（Desktop 广播给 renderer）。
export type RunnerWorkspaceCrewDebugSnapshotListener = (
  event: ChatWorkspaceCrewDebugSnapshotChangedEvent
) => void

