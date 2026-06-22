import type { ModelMessage } from 'ai'

import type {
  ContextPayloadStore,
  ToolCapabilityPage,
  ToolOrchestratorApi,
} from '@velaros/agent-runtime'
import type { SubAgentTypeId } from '@velaros/core/constants/subAgent'
import type { Logger } from '@velaros/core/logger'
import type {
  AgentDelegationContract,
  AgentDeveloperContext,
  AgentProviderAdapterConfig,
  AgentRoleId,
  AgentSkillDescriptor,
  AgentSurfaceId,
  AppLocale,
  BrowserControlMode,
  ChatContextEvidenceRecord,
  ChatProviderId,
  ModelRequestOptions,
  SessionLineageContext,
  SystemSafetyEmergencyStopRequest,
  SystemSafetyEmergencyStopResult,
  TeamModelRouteCategory,
  ThinkingDepth,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolExecutionApi,
  ToolPermission,
  ToolSurfaceProfileId,
  WorkspaceAutoApprovalNotice,
  WorkspaceCommandResult,
  WorkspaceFileEntry,
  WorkspaceFindFilesOptions,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
  WorkspaceListOptions,
  WorkspaceProjectInfo,
  WorkspaceReadFileResult,
  WorkspaceRunCommandOptions,
  WorkspaceRunVerificationOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceSwitchSuggestion,
  WorkspaceVerificationRunResult,
} from '@velaros/core/types'
import type { WorkspaceKernel } from '@velaros/workspace'

import type { ExecutionEventBus } from '../execution/Events'
import type { HostExecutionSandbox } from '../execution/sandbox'
import type { WorkspaceCrewToolContext } from '../workspace/crew/WorkspaceCrewToolContext'
import type {
  WorkspaceSandbox,
  WorkspaceWritebackInput,
  WorkspaceWritebackResult,
} from '../workspace/sandbox'

import type { ToolActiveContextApi } from './context/ActiveContextTypes'
import type { ToolCodingSessionApi } from './context/CodingSessionTypes'
import type { ToolComputerApi } from './context/ComputerContextTypes'
import type { ToolConversationContextApi } from './context/ConversationContextTypes'
import type { ToolGovernanceApi } from './context/GovernanceContextTypes'
import type { ToolKnowledgeApi } from './context/KnowledgeContextTypes'
import type { ToolMemoryApi } from './context/MemoryContextTypes'
import type { ToolRoleApi } from './context/RoleContextTypes'
import type { ToolRuntimeApi } from './context/RuntimeContextTypes'
import type { ToolSystemApi } from './context/SystemContextTypes'
import type { ToolBrowserApi } from './ToolBrowserTypes'

export type { ToolActiveContextApi } from './context/ActiveContextTypes'
export type {
  CodingSessionSnapshot,
  CodingVerificationFailure,
  ToolCodingSessionApi,
} from './context/CodingSessionTypes'
export type { ToolComputerApi } from './context/ComputerContextTypes'
export type { ToolConversationContextApi } from './context/ConversationContextTypes'
export type {
  DelegationInspectionInput,
  DelegationInspectionResult,
  ToolGovernanceApi,
} from './context/GovernanceContextTypes'
export type { ToolKnowledgeApi } from './context/KnowledgeContextTypes'
export type { ToolMemoryApi } from './context/MemoryContextTypes'
export type { ToolRoleApi } from './context/RoleContextTypes'
export type { ToolRuntimeApi } from './context/RuntimeContextTypes'
export type { ToolSystemApi } from './context/SystemContextTypes'
export type { BrowserPageState, ToolBrowserApi, ToolBrowserRuntimeApi } from './ToolBrowserTypes'
export type {
  AgentConfig,
  AgentDeveloperContext,
  AgentEvent,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolExecutionApi,
  ToolPermission,
} from '@velaros/core/types'

export interface ToolRuntimeEvidenceApi {
  /** 记录本次 agent 执行中新产生的 host-observed evidence。 */
  record: (records: readonly ChatContextEvidenceRecord[]) => void
  /** 读取本次 agent 执行中已产生的 runtime evidence。 */
  list: () => readonly ChatContextEvidenceRecord[]
}

export interface ToolRoleSkillReadResult {
  descriptor: AgentSkillDescriptor
  markdown: string
}

export interface ToolSkillsApi {
  /** 列出当前角色和 selectedSkillIds 下可见的技能描述。 */
  listRoleSkills: () => AgentSkillDescriptor[]
  /** 读取当前角色可见技能正文；不可见或不存在时返回 null。 */
  readRoleSkill: (skillId: string) => Nullable<ToolRoleSkillReadResult>
}

export interface ToolBackgroundJobOutputSnapshot {
  id: string
  sessionId: string
  parentSessionId?: string
  kind: string
  label: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  truncated?: boolean
  omittedChars?: number
  artifactError?: string
  output: string
}

export interface ReadToolBackgroundJobOutputInput {
  jobId: string
  mode: 'incremental' | 'snapshot'
}

export interface WaitToolBackgroundJobsInput {
  jobIds?: readonly string[]
  timeoutMs?: number
}

export interface CancelToolBackgroundJobInput {
  jobId: string
}

export interface ToolSafetyApi {
  requestEmergencyStop: (
    input: SystemSafetyEmergencyStopRequest
  ) => Promise<SystemSafetyEmergencyStopResult>
}

/** 工具访问工作区文件、代码索引、Git 和命令执行的 API。 */
export interface ToolWorkspaceApi {
  /** 当前执行根路径。 */
  getRootPath: () => string
  /** 临时切到某个目录执行 action。 */
  runInDirectory: <T>(path: string, action: () => Promise<T>) => Promise<T>
  /**
   * 返回当前根路径对应的工作区内核实例。
   * 工具通过这里调用准备编辑、应用编辑、回滚和校验等事务操作。
   * 注意：内核是异步懒初始化的，首次调用可能触发实例创建。
   */
  kernel: () => Promise<WorkspaceKernel>
  /** 返回指定 root 的工作区内核实例，用于只读跨执行根画像。 */
  kernelForRoot: (rootPath: string) => Promise<WorkspaceKernel>
  /** 写入/切换工作区前的授权检查。 */
  prepareWorkspaceSwitch: (
    path: string,
    reason: string,
    options?: WorkspaceSwitchPreparationOptions
  ) => Promise<WorkspaceAuthorizationDecision>
  /** 工作区相关操作前确认目标项目已激活；必要时请求进入/切换工作区。 */
  prepareMutationWorkspace: (
    input: WorkspaceMutationAuthorizationInput
  ) => Promise<WorkspaceAuthorizationDecision>
  /** 列出工作区文件。 */
  listFiles: (options?: WorkspaceListOptions) => Promise<WorkspaceFileEntry[]>
  /** 按名称/模式查找文件。 */
  findFiles: (options: WorkspaceFindFilesOptions) => Promise<WorkspaceFileEntry[]>
  /** 获取项目类型、包管理器、脚本等基础信息。 */
  getProjectInfo: () => Promise<WorkspaceProjectInfo>
  /** 获取指定 root 的项目类型、包管理器、脚本等基础信息。 */
  getProjectInfoForRoot: (rootPath: string) => Promise<WorkspaceProjectInfo>
  /** 执行验证计划并返回结构化结果。 */
  runVerificationPlan: (
    options?: WorkspaceRunVerificationOptions,
    abortSignal?: AbortSignal
  ) => Promise<WorkspaceVerificationRunResult>
  /** 按范围读取单个文件。 */
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult>
  /** 按同一范围读取多个文件。 */
  readFiles: (
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult[]>
  /** 在工作区文件内容中搜索。 */
  searchInFiles: (options: WorkspaceSearchOptions) => Promise<WorkspaceSearchMatch[]>
  /** 获取 Git 状态。 */
  getGitStatus: () => Promise<WorkspaceGitStatusResult>
  /** 列出有变更的文件。 */
  listChangedFiles: () => Promise<WorkspaceGitFileStatusEntry[]>
  /** 获取 Git diff。 */
  getGitDiff: (options?: WorkspaceGitDiffOptions) => Promise<WorkspaceGitDiffResult>
  /** 在工作区中运行命令。 */
  runCommand: (
    command: string,
    options?: WorkspaceRunCommandOptions,
    allowDangerous?: boolean,
    abortSignal?: AbortSignal
  ) => Promise<WorkspaceCommandResult>
}

export type ToolWorkspaceSandboxMode = 'primary' | 'shared-child' | 'isolated-child'

export interface WorkspaceSandboxChildInput {
  sourceRoot?: string
  sessionId?: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

/** 宿主侧沙盒作用域；不作为模型可调用的工具暴露。 */
export interface ToolWorkspaceSandboxApi {
  mode: ToolWorkspaceSandboxMode
  current: WorkspaceSandbox
  createChildSandbox: (input: WorkspaceSandboxChildInput) => Promise<WorkspaceSandbox>
  writeBackSandbox: (
    sandbox: WorkspaceSandbox,
    verify?: WorkspaceWritebackInput['verify']
  ) => Promise<WorkspaceWritebackResult>
  cleanupSandbox: (sandbox: WorkspaceSandbox) => Promise<void>
}

export interface HostSandboxChildInput {
  sessionId?: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

/** 宿主/系统命令沙盒作用域；不作为模型可调用的工具暴露。 */
export interface ToolHostSandboxApi {
  current: HostExecutionSandbox
  createChildSandbox: (input: HostSandboxChildInput) => Promise<HostExecutionSandbox>
  cleanupSandbox: (sandbox: HostExecutionSandbox) => Promise<void>
}

/** 工作区写操作授权请求。 */
export interface WorkspaceMutationAuthorizationInput {
  /** 可选当前工作目录。 */
  cwd?: string
  /** 操作名称，用于生成确认文案。 */
  operation: string
  /** 目标路径；为空时按 cwd 或当前 root 判断。 */
  targetPath?: LooseOptional<string>
  /** 授权通过后是否激活该 root。 */
  activate?: boolean
}

export interface WorkspaceSwitchPreparationOptions {
  action?: 'add' | 'switch'
}

export type WorkspaceMutationAuthorizationScope = 'operation' | 'workspace'

/** 工作区授权决策结果。 */
export interface WorkspaceAuthorizationDecision {
  /** 用户/策略是否允许本次操作。 */
  approved: boolean
  /** 本次决策对应的工作区 root。 */
  rootPath: string
  /** 是否发生了 active root 切换。 */
  switched: boolean
  /** 目标 root 是否原本就已授权。 */
  alreadyAuthorized: boolean
  /** 拒绝时给工具/模型看的原因。 */
  rejectionMessage: Nullable<string>
  /** 成功或拒绝的可读说明。 */
  message: string
  /** 本次没有立即切换，而是发出了非阻塞建议卡。 */
  deferred?: boolean
  /** 非阻塞工作区切换建议；用户可在 UI 上选择是否执行。 */
  workspaceSwitchSuggestion?: WorkspaceSwitchSuggestion
  /** 会话风险确认自动批准触发时的可见 UI 记录。 */
  workspaceAutoApprovalNotice?: WorkspaceAutoApprovalNotice
  /** 本次确认是否由会话风险确认策略完成。 */
  autoApproved?: boolean
  /** 授权范围。当前策略进入工作区后统一为 workspace。 */
  authorizationScope?: WorkspaceMutationAuthorizationScope
}

/**
 * 工具执行上下文。
 *
 * 每次 Agent 执行都会构建一个 ToolContext。工具不直接依赖全局单例，
 * 而是通过这里拿到权限、session、workspace、browser、system、execution 等能力。
 */
export interface ToolContext {
  /** 父执行的取消信号。 */
  abortSignal: AbortSignal
  /** 工具专用日志器。 */
  log: Logger
  /** 发起执行的窗口 id。 */
  windowId: number
  /** 当前 source session id。 */
  sessionId: string
  /** 当前工作区上下文 id；用于同一 session 内隔离 workspace-scoped memory 与检索。 */
  workspaceContextId?: LooseOptional<string>
  /** 当前可见 session 历史的分支/检查点血缘。 */
  sessionLineage?: LooseOptional<SessionLineageContext>
  /** 当前 UI/执行语言。 */
  locale: AppLocale
  /** 用户在本次请求中选择的技能。 */
  selectedSkillIds: string[]
  /** 显式开发者上下文；只由受控入口设置。 */
  developerContext?: LooseOptional<AgentDeveloperContext>
  /** 当前 AI surface；用于隔离场景工具、上下文和 prompt。 */
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  /** 浏览器操作优先级：默认结构化代码驱动，或屏幕视觉驱动。 */
  browserControlMode: BrowserControlMode
  /** 本次执行的模型运行时；后台测试上下文可能不注入。 */
  runtime?: ToolRuntimeApi
  /** 已授予权限集合，ToolRegistry 会据此过滤工具。 */
  grantedPermissions: ReadonlySet<ToolPermission>
  /** 本轮是否处于显式计划模式；只影响提示/计划能力，不限制工具执行。 */
  planningMode: boolean
  /** 当前 session 是否有可用工作区 root。 */
  hasWorkspaceRoot: () => boolean
  /** 当前 session 是否处于 browser site 模式。 */
  isBrowserModeActive: () => boolean
  /** 系统设置中某个工具是否启用。 */
  isToolSystemEnabled: (toolName: string) => boolean
  /** 代码会话状态跟踪。 */
  codingSession: ToolCodingSessionApi
  /** 记忆 API。 */
  memory: ToolMemoryApi
  /** 知识 API。 */
  knowledge: ToolKnowledgeApi
  /** 当前角色可见技能的只读 API。 */
  skills: ToolSkillsApi
  /** 工作区 API。 */
  workspace: ToolWorkspaceApi
  /** 系统设置中 workspace sandbox 是否启用；实际本轮是否已进入 sandbox 见 workspaceSandbox。 */
  workspaceSandboxEnabled?: boolean
  /** 当前任务级 workspace sandbox scope；仅宿主和子 Agent 派发器使用。 */
  workspaceSandbox?: ToolWorkspaceSandboxApi
  /** 当前任务级 host execution sandbox scope；系统命令未指定 cwd 时使用。 */
  hostSandbox?: ToolHostSandboxApi
  /** 浏览器 API。 */
  browser: ToolBrowserApi
  /** 系统 API。 */
  system: ToolSystemApi
  /** 电脑安全防护 API。 */
  safety?: ToolSafetyApi
  /** 桌面控制（Computer Use）API。 */
  computer: ToolComputerApi
  /** 委派治理 API。 */
  governance: ToolGovernanceApi
  /** Crew Runtime 跨 workspace 委派入口；只有 principal/main agent 注入。 */
  workspaceCrew?: WorkspaceCrewToolContext
  /** 活跃上下文 API。 */
  activeContext: ToolActiveContextApi
  /** 历史会话/工具 payload 的按需检索 API。 */
  conversation: ToolConversationContextApi
  /** 内容寻址上下文 payload 存储；Agent runtime 用于把大工具结果 page-out 为 payloadRef。 */
  contextPayloadStore?: ContextPayloadStore
  /** Context OS evidence ledger；compact 后 rehydration 注入 pinned evidence。 */
  evidenceLedger?: readonly ChatContextEvidenceRecord[]
  /** 本次 agent 执行内即时增长的 host evidence；供后续同轮控制工具核验 claims。 */
  runtimeEvidence?: ToolRuntimeEvidenceApi
  /** Context OS 派生视图已激活；为 true 时跳过 conversation 级 fold。 */
  contextViewActive?: boolean
  /** 当前角色信息。 */
  role: ToolRoleApi
  /** Solo coding workflow orchestrator；未启用时为空。 */
  orchestrator?: ToolOrchestratorApi
  /** 执行 API；后台查询场景可能为空。 */
  execution: Nullable<ToolExecutionApi>
  /** 列出工具：enabled=本轮可执行，all=当前运行态可用全集，catalog=注册目录全集。 */
  listTools: (scope?: ToolAvailabilityScope) => ToolDescriptor[]
  /** 列出工具类别：enabled=本轮可执行，all=当前运行态可用全集，catalog=注册目录全集。 */
  listToolCategories: (scope?: ToolAvailabilityScope) => ToolCategoryOverview[]
  /** 列出运行时工具页表；优先来自能力注册表，供 ToolSpace 避免重建工具页。 */
  listCapabilityPages?: () => ToolCapabilityPage[]
  /**
   * 返回某个已注册工具的真实 JSON input schema（按当前 surface）。
   * 供 ContextOS `tool_read` 暴露调用契约；不改变会话状态，也不绕过执行权限。
   */
  describeToolInputSchema?: (
    toolName: string
  ) => Nullable<{ profileId: ToolSurfaceProfileId | 'base'; description: string; schema: unknown }>

  /** 读取当前启用的工具类别。 */
  getEnabledToolCategories: () => ToolCategoryId[]
  /** 本轮模型 schema 中真实暴露的工具名；运行模式裁剪后由 agent loop 写入。 */
  getCurrentVisibleToolNames: () => string[]
  /** 写入本轮模型 schema 中真实暴露的工具名。 */
  setCurrentVisibleToolNames: (toolNames: string[]) => void
  /** 读取某工具本轮暴露给模型时的注册签名，用于拒绝 provider-turn stale tool call。 */
  getCurrentVisibleToolRegistrationSignature?: (toolName: string) => Nullable<string>
  /** 写入本轮模型 schema 中真实暴露工具的注册签名。 */
  setCurrentVisibleToolRegistrationSignatures?: (signatures: Record<string, string>) => void
  /** 读取某工具本轮真实暴露给模型的 surface；base 表示主 schema。 */
  getCurrentVisibleToolSurfaceProfile: (
    toolName: string
  ) => Nullable<ToolSurfaceProfileId | 'base'>
  /** 写入本轮每个工具真实暴露给模型的 surface。 */
  setCurrentVisibleToolSurfaceProfiles: (
    profiles: Record<string, ToolSurfaceProfileId | 'base'>
  ) => void
  /**
   * 子 Agent query 入口；同时是递归护栏的一部分——子 Agent 的上下文会把它覆盖为抛错，
   * 阻止孙 Agent 派发（见 createSubAgentContext）。主 Agent 实际派发统一走 dispatchSubAgent。
   */
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
  /** 主 Agent 按需派发子 Agent（dispatch_agent 工具入口）。 */
  dispatchSubAgent?: (input: SubAgentDispatchInput) => Promise<string>
  /** 读取当前会话拥有的内核后台 job 输出。 */
  readBackgroundJobOutput?: (
    input: ReadToolBackgroundJobOutputInput
  ) => Promise<Nullable<ToolBackgroundJobOutputSnapshot>>
  /** 等待当前会话拥有的内核后台 job 完成，超时则返回当前快照。 */
  waitBackgroundJobs?: (
    input: WaitToolBackgroundJobsInput
  ) => Promise<ToolBackgroundJobOutputSnapshot[]>
  /** 取消当前会话拥有的单个内核后台 job。 */
  cancelBackgroundJob?: (
    input: CancelToolBackgroundJobInput
  ) => Promise<Nullable<ToolBackgroundJobOutputSnapshot>>
  /** 子 Agent 运行中请求父上下文扩展工具分类。父上下文中为空。 */
  requestToolCategoryAccess?: (
    categories: ToolCategoryId[],
    reason: string
  ) => Promise<SubAgentToolCategoryRequestResult>
}

/** 子 Agent 查询选项。 */
export interface SubAgentOptions {
  /** 子 Agent 可用工具类别。 */
  toolCategories?: ToolCategoryId[]
  /** 子 Agent 可用工具名白名单；用于固定小面的预设。 */
  allowedTools?: string[]
  /** 子 Agent 身份说明。 */
  identity?: string
  /** 内部运行作用域：用于隔离子 Agent provider 上下文 epoch。 */
  contextEpochScope?: string
  /** 传给子 Agent 的补充上下文。 */
  context?: string
  /** 指定子 Agent 角色。 */
  roleId?: AgentRoleId
  /** 委派治理契约。 */
  delegation?: AgentDelegationContract
  /** 临时模型运行时覆盖。 */
  runtimeOverride?: SubAgentRuntimeOverride
  /** 复用或注入执行事件总线。 */
  events?: ExecutionEventBus
  /** 子 Agent 在运行中向父上下文申请扩展工具分类。 */
  requestToolCategories?: (
    categories: ToolCategoryId[],
    reason: string,
    options?: { childRoleId?: AgentRoleId }
  ) => Promise<SubAgentToolCategoryRequestResult>
  /** 内部 worker 使用：把子 Agent 文本增量发给事件总线。 */
  streamTextDeltas?: boolean
  /**
   * 子 Agent 软上限时间戳（epoch ms）。到点后子 Agent 不被硬杀，而是被要求收尾返回
   * 当前进展，交父 Agent 决定是否续派；未设置则不施加软上限。
   */
  softDeadlineAt?: number
  /** 内部逃生阀：默认不得因目标模式关闭子 Agent 轮次上限收尾。 */
  turnCapDisabled?: boolean
  /** 主 Agent relay 的运行中引导消费回调。 */
  consumeRelayedGuidance?: () => Nullable<string>
  /** 续跑时注入的子 Agent 对话历史。 */
  initialHistory?: ModelMessage[]
  /** 子 Agent 每轮结束后回写对话历史。 */
  onHistoryUpdate?: (history: ModelMessage[]) => void
  /** 子 Agent worker 专用中断信号（与 relay abort 联动）。 */
  workerAbortSignal?: AbortSignal
}

/** dispatch_agent 工具入参（ToolContext 派发入口）。 */
export interface SubAgentDispatchInput {
  agentName?: string
  subagentType?: SubAgentTypeId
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
  /** 覆盖团队模型路由分类。 */
  routeCategory?: TeamModelRouteCategory
  /** 附加到子 Agent 指令的上下文片段。 */
  attachments?: string[]
  /** 配合 threadId 中断正在运行的子 Agent。 */
  interrupt?: boolean
}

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

/** 子 Agent 可临时覆盖的模型运行时配置。 */
export interface SubAgentRuntimeOverride {
  /** 模型 provider。 */
  provider: ChatProviderId
  /** 模型名称。 */
  model: string
  /** 模型请求参数。 */
  modelRequestOptions?: ModelRequestOptions
  /** 本次子 Agent 模型运行策略。 */
  thinkingDepth?: ThinkingDepth
  /** 临时 API key。 */
  apiKey: string
  /** 临时 base URL。 */
  baseURL: string
  /** 用户上传的自定义 provider adapter。 */
  adapter?: LooseOptional<AgentProviderAdapterConfig>
}
