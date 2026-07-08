import type {
  SystemActiveProjectInference,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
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
  SystemNotificationRequest,
  SystemNotificationResult,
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
  WorkspaceRootEntry,
} from '@velaros/core/types'

/** 工具访问系统层能力的 API。 */
export interface ToolSystemApi {
  /** 获取系统总览，包括环境、工作区、进程等摘要。 */
  getOverview: () => SystemOverview
  /** 检查 shell、PATH、常用命令是否可用。 */
  inspectEnvironment: (commands?: string[]) => Promise<SystemEnvironmentInspection>
  /** 在系统范围搜索项目、文件或应用线索。 */
  globalSearch: (
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ) => Promise<SystemGlobalSearchResult>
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
  /** 终止当前会话可控制的后台任务。 */
  terminateBackgroundTask: (
    request: Omit<SystemBackgroundTaskTerminateRequest, 'sessionId'>
  ) => SystemBackgroundTaskTerminateResult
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
  /** 通过系统通知中心向用户发送 OS 级短提醒。 */
  sendNotification: (request: SystemNotificationRequest) => SystemNotificationResult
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
    allowDangerous?: boolean,
    abortSignal?: AbortSignal
  ) => Promise<SystemCommandResult>
  /** 当前平台是否支持刷新 shell 环境。 */
  canRefreshShellEnvironment: () => boolean
  /** 当前平台是否支持启动后台命令。 */
  canStartBackgroundCommands: () => boolean
}
