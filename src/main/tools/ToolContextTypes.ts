import type { RuntimeReminderConsumeResult, RuntimeReminderScheduler } from '@velaros/agent-runtime'
import type { RuntimeReminderInput } from '@velaros/agent-runtime'
import type { ToolOrchestratorApi } from '@velaros/agent-runtime'
import type { WorkspaceKernel } from '@velaros/workspace'

import type { Logger } from '@shared/logger'
import type {
  ActiveContextArchiveFilter,
  ActiveContextArtifact,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  ActiveContextListOptions,
  ActiveContextUpsertInput,
  AgentDelegationContract,
  AgentDeveloperContext,
  AgentProviderAdapterConfig,
  AgentRoleId,
  AgentSurfaceId,
  AppLocale,
  AutoVerificationMode,
  BrowserControlMode,
  CapabilityAutoApprovalNotice,
  ChatContextReadEvidenceRequest,
  ChatContextReadEvidenceResult,
  ChatContextReadToolPayloadRequest,
  ChatContextRetrievedPayload,
  ChatContextRetrievePayloadRequest,
  ChatContextSearchConversationHistoryRequest,
  ChatContextSearchConversationHistoryResult,
  ChatContextSearchTerminalOutputRequest,
  ChatContextSearchTerminalOutputResult,
  ChatPromptFeatureId,
  ChatProviderId,
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
  ModelRequestOptions,
  RunProfileSelectionId,
  SystemActiveProjectInference,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemDevEnvironmentSummary,
  SystemDevEnvironmentSummaryOptions,
  SystemDevRuntimeDiagnosis,
  SystemDevRuntimeDiagnosisOptions,
  SystemDiscoveredProject,
  SystemEnvironmentInspection,
  SystemGlobalSearchOptions,
  SystemGlobalSearchResult,
  SystemMetricsSnapshot,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemOverview,
  SystemProcessInfo,
  SystemProcessProjectAssociation,
  SystemProcessProjectAssociationOptions,
  SystemProcessQueryOptions,
  SystemProjectContextOptions,
  SystemProjectContextSummary,
  SystemProjectDiscoveryOptions,
  SystemRecentLogEntry,
  SystemRecentLogQueryOptions,
  SystemRecentProjectEntry,
  SystemRevealPathResult,
  SystemRunCommandOptions,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
  ThinkingDepth,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolExecutionApi,
  ToolPermission,
  ToolSurfaceProfileId,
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
  WorkspaceRootEntry,
  WorkspaceRunCommandOptions,
  WorkspaceRunVerificationOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@shared/types'

import type { ExecutionEventBus } from '../execution/Events'

import type { ToolBrowserApi } from './ToolBrowserTypes'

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
} from '@shared/types'

/** 工具访问记忆系统的最小 API。 */
export interface ToolMemoryApi {
  /** 新增或更新一条长期记忆。 */
  upsertMemory: (input: MemoryUpsertInput) => Promise<MemoryRecord>
  /** 按 id 读取单条记忆。 */
  getMemory: (id: string) => Promise<MemoryRecord>
  /** 按条件列出记忆记录。 */
  listMemories: (options?: MemoryListOptions) => Promise<MemoryRecord[]>
  /** 语义/文本搜索记忆，用于工具侧快速召回上下文。 */
  searchMemories: (query: string, options?: MemorySearchOptions) => Promise<MemorySearchResult[]>
  /** 归档或恢复一条记忆；模型侧只暴露归档，不暴露真删除。 */
  setMemoryArchived: (id: string, archived: boolean) => Promise<MemoryRecord>
}

/** 工具访问知识库的最小 API。 */
export interface ToolKnowledgeApi {
  /** 读取知识库索引健康状态。 */
  getDiagnostics: () => Promise<KnowledgeDiagnostics>
  /** 触发知识库重建或增量索引。 */
  reindexKnowledge: (options?: KnowledgeReindexOptions) => Promise<KnowledgeReindexResult>
  /** 确保某个工作区的 knowledge 快照已同步到索引。 */
  ensureWorkspaceSynced: (
    workspaceRoot: string,
    options?: KnowledgeWorkspaceSyncOptions
  ) => Promise<KnowledgeWorkspaceSyncResult>
  /** 搜索知识库文档片段。 */
  searchKnowledge: (
    query: string,
    options: KnowledgeSearchOptions
  ) => Promise<KnowledgeSearchResult[]>
}

/** 记录验证失败的命令、状态和问题摘要。 */
export interface CodingVerificationFailure {
  /** 失败的验证命令。 */
  command: string
  /** 失败类型：退出失败或超时。 */
  status: Extract<WorkspaceVerificationStatus, 'failed' | 'timed-out'>
  /** 从输出中提炼的问题摘要。 */
  issues: string[]
}

/** 当前 coding session 的行为状态，用于提醒模型检查变更和运行验证。 */
export interface CodingSessionSnapshot {
  /** 本轮会话中被修改过的路径。 */
  modifiedPaths: string[]
  /** 是否发生过写文件/补丁/移动等工作区修改。 */
  hasWorkspaceEdits: boolean
  /** 是否已经检查过工作区内容或 diff。 */
  hasWorkspaceInspection: boolean
  /** 修改后是否还需要提醒模型查看变更。 */
  needsChangeInspection: boolean
  /** 修改后是否还需要提醒模型运行验证命令。 */
  needsVerificationCommand: boolean
  /** 当前修改批次是否已经发过查看变更提醒。 */
  reminderIssuedForCurrentEdits: boolean
  /** 当前修改批次是否已经发过验证提醒。 */
  verificationReminderIssuedForCurrentEdits?: boolean
  /** 最近一次验证状态。 */
  latestVerificationStatus: Nullable<WorkspaceVerificationStatus>
  /** 当前仍需要处理的验证失败。 */
  activeVerificationFailure: Nullable<CodingVerificationFailure>
  /** 本会话内连续验证失败次数；成功验证后清零。 */
  consecutiveVerificationFailures?: number
}

/** Agent 执行期间的代码会话跟踪 API。 */
export interface ToolCodingSessionApi {
  /** 记录工具结果，用于更新是否写过文件、是否检查过变更等状态。 */
  recordToolResult: (toolName: string, result: any) => void
  /** 记录包含入参的工具结果，可用于发现重复工具调用。 */
  recordToolCallResult: (toolName: string, args: Record<string, any>, result: any) => void
  /** 记录包含入参的工具失败，用于识别重复失败和生成恢复提示。 */
  recordToolCallFailure: (
    toolName: string,
    args: Record<string, any>,
    error: { code?: LooseOptional<string>; reason?: LooseOptional<string> }
  ) => void
  /** 如果模型重复调用同一工具，返回可直接提示模型的提醒文案。 */
  getRedundantToolCallMessage: (toolName: string, args: Record<string, any>) => Nullable<string>
  /** 运行时提醒调度器（声明式 producer）；调用方应配合 finalizeReminderConsumeResult 同步 tracker 标记。 */
  getReminderScheduler: () => RuntimeReminderScheduler
  /** 组装一次 producer 评估所需的输入；可选传入自动验证模式供 remind 类 producer 使用。 */
  buildReminderInput: (options?: {
    autoVerificationMode?: AutoVerificationMode
  }) => RuntimeReminderInput
  /**
   * 在成功 consume 调度器结果后调用：根据 producerId 同步 reminderIssuedForVersion /
   * verificationReminderIssued 等 tracker 旁路状态（与 per-edit-version scope 互补）。
   */
  finalizeReminderConsumeResult: (result: Nullable<RuntimeReminderConsumeResult>) => void
  /** 获取本 agent run 内所有已记录文件变更（供 get_session_edit_log 工具使用）。 */
  getRecentFileChanges: () => Array<{
    toolName: string
    path: string
    created: boolean
    added: number
    removed: number
    changeId: string
  }>
  /** 标记本轮已经发过验证提醒。 */
  recordVerificationReminderIssued: () => void
  /** 记录验证计划运行结果，更新最新验证状态。 */
  recordVerificationPlanResult: (result: WorkspaceVerificationRunResult) => void
  /** 手动记录某条命令失败，用于后续提醒。 */
  recordVerificationFailure: (
    command: string,
    status: Extract<WorkspaceVerificationStatus, 'failed' | 'timed-out'>,
    issues: string[]
  ) => void
  /** 获取当前代码会话状态快照。 */
  getSnapshot: () => CodingSessionSnapshot
  /** 启用一组工具类别，并返回实际新增的类别。 */
  enableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  /** 标记具体工具名在后续轮次需要注入 schema，并覆盖运行模式预算裁剪。 */
  enableToolNames: (toolNames: string[], reason?: string) => string[]
  /** 从会话卸载按需工具类别（不可卸载默认类别）。 */
  disableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  /** 检查当前 session 是否有某个类别的访问权。 */
  hasToolCategoryAccess: (category: ToolCategoryId) => boolean
  /** 检查某个类别是否在本轮应注入模型 schema。 */
  hasActiveToolCategoryAccess: (category: ToolCategoryId) => boolean
  /** 检查某个类别是否属于当前场景允许的工具边界。 */
  isToolCategoryAllowed: (category: ToolCategoryId) => boolean
  /** 当前场景是否允许自主写入记忆。 */
  isMemoryAutonomyEnabled: () => boolean
  /** 读取当前启用的工具类别。 */
  getEnabledToolCategories: () => ToolCategoryId[]
  /** 读取本轮实际注入模型 schema 的工具类别。 */
  getActiveToolCategories: () => ToolCategoryId[]
  /** 当前会话暴露给模型的工具模式复杂度。 */
  getToolSurfaceProfile: () => ToolSurfaceProfileId
  /** 切换当前会话暴露给模型的工具模式复杂度。 */
  setToolSurfaceProfile: (profile: ToolSurfaceProfileId, reason?: string) => ToolSurfaceProfileId
  /** 当前会话的综合运行模式。 */
  getRunProfile: () => RunProfileSelectionId
  /** 用户显式开启、应覆盖预算裁剪的工具类别。 */
  getBudgetOverrideToolCategories: () => ToolCategoryId[]
  /** 用户显式加载、应覆盖预算裁剪的工具名。 */
  getBudgetOverrideToolNames: () => string[]
  /** 切换当前会话的综合运行模式。 */
  setRunProfile: (profile: RunProfileSelectionId, reason?: string) => RunProfileSelectionId
  /** 授予当前 session 临时类别批准。 */
  grantSessionToolCategoryApproval: (category: ToolCategoryId, reason?: string) => ToolCategoryId[]
  /** 检查某类别是否已被 session 临时批准。 */
  hasSessionToolCategoryApproval: (category: ToolCategoryId) => boolean
  /** 列出 session 临时批准的类别。 */
  getSessionApprovedToolCategories: () => ToolCategoryId[]
  /**
   * 消费某类别的 auto-approve notice（每条只展示一次）。
   * 工具首次执行成功时调用；返回非 null 时附加到工具结果，renderer 据此渲染 UI 卡片。
   */
  consumePendingAutoApprovalNotice: (
    category: ToolCategoryId
  ) => Nullable<CapabilityAutoApprovalNotice>
  /** 启用 prompt feature，例如 office 或 browser。 */
  enablePromptFeatures: (features: ChatPromptFeatureId[], reason?: string) => ChatPromptFeatureId[]
  /** 卸载 prompt feature。 */
  disablePromptFeatures: (
    features: ChatPromptFeatureId[],
    reason?: string
  ) => ChatPromptFeatureId[]
  /** 检查 prompt feature 是否可用。 */
  hasPromptFeatureAccess: (feature: ChatPromptFeatureId) => boolean
  /** 列出当前启用的 prompt feature。 */
  getEnabledPromptFeatures: () => ChatPromptFeatureId[]
  /**
   * 会话内各路径的最新内核 revision（由成功的 workspace read / apply 等工具结果推进）。
   * 用于发往模型前压缩过期的读文件工具快照。
   */
  getWorkspaceRevisionHints: () => Record<string, string>
  /** Workbench / fs.watch 等检测到的外部写入路径；与内核 revision map 一并传给 history sanitize。 */
  getWorkspaceExternallyTouchedPaths: () => readonly string[]
  /** 在每轮模型请求开始前Drain的外部触摸路径汇总后进 CodingSession（带去抖内核写入避让）。 */
  notifyExternalFilesystemTouches: (relativePaths: readonly string[]) => void
}

/** 工具访问工作区文件、代码索引、Git 和命令执行的 API。 */
export interface ToolWorkspaceApi {
  /** 当前执行根路径。 */
  getRootPath: () => string
  /** 临时切到某个目录执行 action。 */
  runInDirectory: <T>(path: string, action: () => Promise<T>) => Promise<T>
  /**
   * 返回当前 root 对应的 @velaros/workspace kernel 实例。
   * 工具通过这里调用 prepareEdit / applyEdit / rollback / validate 等事务操作。
   * 注意：kernel 是 async 懒初始化的，首次调用可能触发实例创建。
   */
  kernel: () => Promise<WorkspaceKernel>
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
    allowDangerous?: boolean
  ) => Promise<WorkspaceCommandResult>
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
  /** @deprecated 进入工作区后不再区分单次编辑授权；保留字段仅兼容旧工具入参。 */
  allowOperationScope?: boolean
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
  workspaceSwitchSuggestion?: any
  /** 会话权限自动批准触发时的可见 UI 记录。 */
  workspaceAutoApprovalNotice?: any
  /** 本次确认是否由会话权限策略完成。 */
  autoApproved?: boolean
  /** 授权范围。当前策略进入工作区后统一为 workspace。 */
  authorizationScope?: WorkspaceMutationAuthorizationScope
}

/** 当前 Agent 角色状态，工具可据此了解身份和可委派方向。 */
export interface ToolRoleApi {
  /** 当前角色 id。 */
  readonly id: AgentRoleId
  /** 角色展示名称。 */
  readonly label: string
  /** 角色职责说明。 */
  readonly description: string
  /** 当前角色允许委派到的下一跳角色。 */
  readonly nextAllowedRoles: AgentRoleId[]
}

/** 工具访问系统层能力的 API。 */
export interface ToolSystemApi {
  /** 获取系统总览，包括环境、工作区、进程等摘要。 */
  getOverview: () => SystemOverview
  /** 检查 shell、PATH、常用命令是否可用。 */
  inspectEnvironment: (commands?: string[]) => Promise<SystemEnvironmentInspection>
  /** 在系统范围搜索项目、文件或应用线索。 */
  globalSearch: (options: SystemGlobalSearchOptions) => Promise<SystemGlobalSearchResult>
  /** 读取 CPU/内存等系统指标快照。 */
  getSystemMetrics: () => Promise<SystemMetricsSnapshot>
  /** 扫描本机可识别的项目目录。 */
  discoverProjects: (options?: SystemProjectDiscoveryOptions) => Promise<SystemDiscoveredProject[]>
  /** 列出最近使用的项目。 */
  listRecentProjects: (
    options?: SystemProjectDiscoveryOptions
  ) => Promise<SystemRecentProjectEntry[]>
  /** 根据窗口、进程、路径等信息推断当前活跃项目。 */
  inferActiveProject: (
    options?: SystemProjectDiscoveryOptions
  ) => Promise<SystemActiveProjectInference>
  /** 获取某个项目的结构化上下文摘要。 */
  getProjectContext: (
    options?: SystemProjectContextOptions
  ) => Promise<Nullable<SystemProjectContextSummary>>
  /** 读取最近系统日志。 */
  readRecentLogs: (options?: SystemRecentLogQueryOptions) => Promise<SystemRecentLogEntry[]>
  /** 将运行中进程和已发现项目做关联。 */
  associateProcessesWithProjects: (
    options?: SystemProcessProjectAssociationOptions
  ) => Promise<SystemProcessProjectAssociation[]>
  /** 汇总当前开发环境。 */
  summarizeCurrentDevEnvironment: (
    options?: SystemDevEnvironmentSummaryOptions
  ) => Promise<SystemDevEnvironmentSummary>
  /** 诊断开发运行时，例如包管理器、脚本和端口占用。 */
  diagnoseDevRuntime: (
    options?: SystemDevRuntimeDiagnosisOptions
  ) => Promise<SystemDevRuntimeDiagnosis>
  /** 列出进程。 */
  listProcesses: (options?: SystemProcessQueryOptions) => Promise<SystemProcessInfo[]>
  /** 列出开放端口。 */
  listOpenPorts: (options?: SystemOpenPortQueryOptions) => Promise<SystemOpenPortInfo[]>
  /** 查询历史命令执行记录。 */
  listCommandRuns: (options?: SystemCommandRunQueryOptions) => SystemCommandRunRecord[]
  /** 查询后台任务记录。 */
  listBackgroundTasks: (
    options?: SystemBackgroundTaskQueryOptions
  ) => Promise<SystemBackgroundTaskRecord[]>
  /** 列出已授权工作区 root。 */
  listWorkspaceRoots: () => WorkspaceRootEntry[]
  /** 新增工作区 root。 */
  addWorkspaceRoot: (path: string) => WorkspaceRootEntry[]
  /** 移除工作区 root。 */
  removeWorkspaceRoot: (path: string) => WorkspaceRootEntry[]
  /** 设置当前 active 工作区 root。 */
  setActiveWorkspaceRoot: (path: string) => WorkspaceRootEntry[]
  /** 刷新 shell 环境变量缓存。 */
  refreshShellEnvironment: () => Promise<SystemShellEnvironmentRefreshResult>
  /** 获取系统工具安装/修复提示。 */
  getSystemToolPromptHints: () => Promise<SystemToolPromptHint[]>
  /** 根据命令和原因生成工具安装建议。 */
  createSystemToolInstallSuggestion: (input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }) => Nullable<SystemToolInstallSuggestion>
  /** 执行系统工具安装建议。 */
  installSystemTool: (request: SystemToolInstallRequest) => Promise<SystemToolInstallResult>
  /** 用系统默认方式打开路径。 */
  openPath: (path: string) => Promise<SystemOpenPathResult>
  /** 在文件管理器中定位路径。 */
  revealPath: (path: string) => Promise<SystemRevealPathResult>
  /** 打开指定应用。 */
  openApplication: (
    application: string,
    options?: SystemOpenApplicationOptions
  ) => Promise<SystemOpenApplicationResult>
  /** 在系统层运行命令，可能会进入后台任务管理。 */
  runCommand: (
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean
  ) => Promise<SystemCommandResult>
  /** 当前平台是否支持刷新 shell 环境。 */
  canRefreshShellEnvironment: () => boolean
  /** 当前平台是否支持启动后台命令。 */
  canStartBackgroundCommands: () => boolean
}

/** 委派前的治理检查输入。 */
export interface DelegationInspectionInput {
  /** 当前发起委派的角色。 */
  currentRoleId: AgentRoleId
  /** 计划委派到的目标角色。 */
  targetRoleId: AgentRoleId
  /** 当前角色允许的下一跳角色列表。 */
  allowedNextRoles: AgentRoleId[]
  /** 委派任务标题。 */
  title?: string
  /** 委派任务正文。 */
  task: string
  /** 额外上下文。 */
  context?: string
  /** 子 Agent 身份说明。 */
  identity?: string
  /** 子 Agent 需要的工具类别。 */
  requestedToolCategories: ToolCategoryId[]
  /** 当前 session 是否有工作区 root。 */
  hasWorkspaceRoot: boolean
}

/** 委派治理检查结果。 */
export interface DelegationInspectionResult {
  /** 是否允许本次委派。 */
  allowed: boolean
  /** 允许或拒绝的原因。 */
  reason: string
  /** 治理判断置信度。 */
  confidence: number
  /** 如果目标角色不合适，给出的替代角色。 */
  suggestedRoleId: Nullable<AgentRoleId>
  /** 建议授予子 Agent 的工具类别。 */
  suggestedToolCategories: ToolCategoryId[]
  /** 给模型的补充指引。 */
  guidance: Nullable<string>
}

/** 工具治理 API，当前主要用于校验子 Agent 委派是否合理。 */
export interface ToolGovernanceApi {
  inspectDelegation: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
}

/** 工具访问活跃上下文的 API。 */
export interface ToolActiveContextApi {
  /** 列出仍需每轮完整注入的活跃上下文。 */
  listActiveContextArtifacts: (
    options?: ActiveContextListOptions
  ) => Promise<ActiveContextArtifact[]>
  /** 新增或更新活跃上下文。 */
  upsertActiveContextArtifact: (input: ActiveContextUpsertInput) => Promise<ActiveContextArtifact>
  /** 归档已完成、废弃或被用户意图切换取代的活跃上下文。 */
  archiveActiveContextArtifacts: (
    filter: ActiveContextArchiveFilter
  ) => Promise<ActiveContextArtifact[]>
  /** 生成治理建议；不会自动归档或删除任何活跃上下文。 */
  assessActiveContextGovernance: (
    options?: ActiveContextGovernanceOptions
  ) => Promise<ActiveContextGovernanceReport>
}

/** 工具按需读取已压缩会话上下文的最小 API。 */
export interface ToolConversationContextApi {
  retrieveContextPayload: (
    input: ChatContextRetrievePayloadRequest
  ) => Promise<ChatContextRetrievedPayload>
  searchConversationHistory: (
    input: ChatContextSearchConversationHistoryRequest
  ) => Promise<ChatContextSearchConversationHistoryResult>
  readEvidence: (input: ChatContextReadEvidenceRequest) => Promise<ChatContextReadEvidenceResult>
  readToolPayload: (
    input: ChatContextReadToolPayloadRequest
  ) => Promise<ChatContextRetrievedPayload>
  searchTerminalOutput: (
    input: ChatContextSearchTerminalOutputRequest
  ) => Promise<ChatContextSearchTerminalOutputResult>
}

/** 本次 Agent 执行使用的模型运行时快照。 */
export interface ToolRuntimeApi {
  /** 当前聊天/worker provider。 */
  provider: ChatProviderId
  /** 当前模型名。 */
  model: string
  /** 当前模型 API key；不等同于第三方工具 API key。 */
  apiKey: string
  /** 当前模型 base URL。 */
  baseURL: string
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
  /** 工作区 API。 */
  workspace: ToolWorkspaceApi
  /** 浏览器 API。 */
  browser: ToolBrowserApi
  /** 系统 API。 */
  system: ToolSystemApi
  /** 委派治理 API。 */
  governance: ToolGovernanceApi
  /** 活跃上下文 API。 */
  activeContext: ToolActiveContextApi
  /** 历史会话/工具 payload 的按需检索 API。 */
  conversation: ToolConversationContextApi
  /** 当前角色信息。 */
  role: ToolRoleApi
  /** Solo coding workflow orchestrator；未启用时为空。 */
  orchestrator?: ToolOrchestratorApi
  /** 执行 API；后台查询场景可能为空。 */
  execution: Nullable<ToolExecutionApi>
  /** 列出当前上下文可见工具。 */
  listTools: (scope?: ToolAvailabilityScope) => ToolDescriptor[]
  /** 列出当前上下文可见工具类别。 */
  listToolCategories: (scope?: ToolAvailabilityScope) => ToolCategoryOverview[]
  /** 读取当前启用的工具类别。 */
  getEnabledToolCategories: () => ToolCategoryId[]
  /** 本轮模型 schema 中真实暴露的工具名；运行模式裁剪后由 agent loop 写入。 */
  getCurrentVisibleToolNames: () => string[]
  /** 写入本轮模型 schema 中真实暴露的工具名。 */
  setCurrentVisibleToolNames: (toolNames: string[]) => void
  /** 读取某工具本轮真实暴露给模型的 surface；base 表示主 schema。 */
  getCurrentVisibleToolSurfaceProfile: (
    toolName: string
  ) => Nullable<ToolSurfaceProfileId | 'base'>
  /** 写入本轮每个工具真实暴露给模型的 surface。 */
  setCurrentVisibleToolSurfaceProfiles: (
    profiles: Record<string, ToolSurfaceProfileId | 'base'>
  ) => void
  /** Team 模式下拉起子 Agent；Solo 模式会抛错。 */
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
}

/** 子 Agent 查询选项。 */
export interface SubAgentOptions {
  /** 子 Agent 可用工具类别。 */
  toolCategories?: ToolCategoryId[]
  /** 子 Agent 身份说明。 */
  identity?: string
  /** 传给子 Agent 的补充上下文。 */
  context?: string
  /** 子 Agent 最大执行步数。 */
  maxSteps?: number
  /** 指定子 Agent 角色。 */
  roleId?: AgentRoleId
  /** 委派治理契约。 */
  delegation?: AgentDelegationContract
  /** 临时模型运行时覆盖。 */
  runtimeOverride?: SubAgentRuntimeOverride
  /** 复用或注入执行事件总线。 */
  events?: ExecutionEventBus
  /** 内部 worker 使用：把子 Agent 文本增量发给事件总线。 */
  streamTextDeltas?: boolean
  /** 内部预算钩子：每轮模型调用前扣减外层 Team 总步数。 */
  onStep?: (turn: number) => void
  /** 内部预算钩子：子 Agent 达到自身 maxSteps 时，从外层预算申请额外步数。 */
  requestAdditionalSteps?: (usedSteps: number, maxSteps: number) => number
}

/** 子 Agent 可临时覆盖的模型运行时配置。 */
export interface SubAgentRuntimeOverride {
  /** 模型 provider。 */
  provider: ChatProviderId
  /** 模型名称。 */
  model: string
  /** 模型请求参数。 */
  modelRequestOptions?: ModelRequestOptions
  /** 本次子 Agent 模型思考深度。 */
  thinkingDepth?: ThinkingDepth
  /** 临时 API key。 */
  apiKey: string
  /** 临时 base URL。 */
  baseURL: string
  /** 用户上传的自定义 provider adapter。 */
  adapter?: LooseOptional<AgentProviderAdapterConfig>
}
