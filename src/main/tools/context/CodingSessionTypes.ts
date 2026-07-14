import type {
  RuntimeReminderConsumeResult,
  RuntimeReminderInput,
  RuntimeReminderScheduler,
  ToolAllocatorRequest,
} from '@velaros/agent-runtime'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  CapabilityAutoApprovalNotice,
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ToolCategoryId,
  ToolSurfaceProfileId,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'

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
  /** 记录本会话向用户展示过一张确认卡。 */
  recordConfirmationCard?: () => void
  /** 记住本会话已由用户批准的风险 scope。 */
  grantConfirmedRiskScope?: (scope: string, reason?: string) => string[]
  /** 检查某个风险 scope 是否已在本会话内由用户批准。 */
  hasConfirmedRiskScope?: (scope: string) => boolean
  /** 列出本会话已批准的风险 scope。 */
  getConfirmedRiskScopes?: () => string[]
  /** 运行时提醒调度器（声明式 producer）；调用方应配合 finalizeReminderConsumeResult 同步 tracker 标记。 */
  getReminderScheduler: () => RuntimeReminderScheduler
  /** 组装一次 producer 评估所需的输入。 */
  buildReminderInput: () => RuntimeReminderInput
  /**
   * 在成功 consume 调度器结果后调用：根据 producerId 同步 reminderIssuedForVersion /
   * verificationReminderIssued 等 tracker 旁路状态（与 per-edit-version scope 互补）。
   */
  finalizeReminderConsumeResult: (result: Nullable<RuntimeReminderConsumeResult>) => void
  /** 最近使用过的工具名（最新在前、去重）；供记忆召回过滤"正在用的工具的用法文档"噪声。 */
  getRecentToolNames?: () => string[]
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
  /** 合并子 Agent 完成后的代码会话状态快照。 */
  mergeSnapshot?: (snapshot: CodingSessionSnapshot) => void
  /** 启用一组工具类别，并返回实际新增的类别。 */
  enableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  /** 标记具体工具名在后续轮次需要注入 schema，并覆盖运行模式预算裁剪。 */
  enableToolNames: (toolNames: string[], reason?: string) => string[]
  /** 移除具体工具名的驻留优先级；下一轮会重新按工具空间预算选择是否暴露。 */
  disableToolNames?: (toolNames: string[], reason?: string) => string[]
  /** 提交下一轮由工具分配器处理的工具租约申请，返回当前待处理申请数。 */
  enqueueToolAllocatorRequest?: (request: ToolAllocatorRequest) => number
  /** Drain 本轮待处理工具分配器申请；agent loop 在每轮模型请求前调用。 */
  drainToolAllocatorRequests?: () => ToolAllocatorRequest[]
  /** 从会话卸载按需工具类别（不可卸载默认类别）。 */
  disableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  /** 进入 browser site 模式：挂载 browser 分类，并自动卸载与 browser 互斥的本地分类。 */
  enterBrowserToolMode?: (reason?: string) => {
    enabledCategories: ToolCategoryId[]
    disabledCategories: ToolCategoryId[]
  }
  /** 离开 browser site 模式：卸载 browser 分类，并按当前项目 root 恢复被自动挂起的分类。 */
  leaveBrowserToolMode?: (
    hasProjectWorkspace?: boolean,
    reason?: string
  ) => {
    enabledCategories: ToolCategoryId[]
    disabledCategories: ToolCategoryId[]
  }
  /** 切回项目工作区：卸载 browser 分类并挂载 workspace bundle。 */
  enterProjectWorkspaceToolMode?: (reason?: string) => {
    enabledCategories: ToolCategoryId[]
    disabledCategories: ToolCategoryId[]
  }
  /** 切回系统工作区：卸载 browser/project 分类并挂载 system-control。 */
  enterSystemWorkspaceToolMode?: (reason?: string) => {
    enabledCategories: ToolCategoryId[]
    disabledCategories: ToolCategoryId[]
  }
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
  /** 读取本次执行当前唯一的工作区身份。 */
  getActiveWorkspaceSpace: () => WorkspaceSpaceKind
  /** 当前会话暴露给模型的工具参数复杂度。 */
  getToolSurfaceProfile: () => ToolSurfaceProfileId
  /** 切换当前会话暴露给模型的工具参数复杂度。 */
  setToolSurfaceProfile: (profile: ToolSurfaceProfileId, reason?: string) => ToolSurfaceProfileId
  /** 当前会话的综合运行模式。 */
  getRunProfile: () => RunProfileSelectionId
  /** 临时切换运行模式时应恢复到的目标模式；为空表示当前无需恢复提示。 */
  getRunProfileRestoreTarget?: () => Nullable<RunProfileSelectionId>
  /** 记录或清除临时运行模式恢复目标。 */
  setRunProfileRestoreTarget?: (
    profile: Nullable<RunProfileSelectionId>
  ) => Nullable<RunProfileSelectionId>
  /** 用户显式开启、应覆盖预算裁剪的工具类别。 */
  getBudgetOverrideToolCategories: () => ToolCategoryId[]
  /** 用户显式加载、应覆盖预算裁剪的工具名。 */
  getBudgetOverrideToolNames: () => string[]
  /** 本轮模型输入侧可用窗口（token），由 agent loop 写入；供编辑预算门控读取。 */
  setUsableContextWindowTokens?: (tokens: Nullable<number>) => void
  /** 读取本轮模型输入侧可用窗口（token）；未知时为 null。 */
  getUsableContextWindowTokens?: () => Nullable<number>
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
  /**
   * 为子 Agent 派生一个隔离的会话追踪器：复制配置与审批快照，但重置 editVersion、
   * 去重指纹、验证熔断、提醒版本等易变运行态，避免并发子 Agent 之间及与父之间串味。
   *
   * 生产环境的 CodingSessionTracker 始终实现该方法（见 AgentRunner.query 的隔离逻辑）；
   * 设为可选仅为简化测试替身，不要求每个 stub 都实现。
   */
  forkForSubAgent?: () => ToolCodingSessionApi
}
