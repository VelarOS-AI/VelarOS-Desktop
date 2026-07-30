/** Desktop 持有的 IPC 包装层，用于连接注入的 Browser、Workspace 与 System 能力。 */

import type {
  BrowserCaptureScreenshotOptions,
  BrowserElementSelection,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserRecipeSkeletonStepKind,
  BrowserUserScriptManageRequest,
  BrowserViewportOptions,
  BrowserWorkspaceArtifactKind,
} from '@velaros-ai/browser/core/contracts'
import type { AppLocale } from '@velaros-ai/core/types'
import type {
  SystemBackgroundTaskTerminateResult,
  SystemDefaultEditorId,
  SystemOverview,
} from '@velaros-ai/system-tools/contracts'
import type {
  WorkspaceGitBranch,
  WorkspaceGitCommitResult,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitLineStats,
  WorkspaceGitLogEntry,
  WorkspaceGitLogOptions,
  WorkspaceGitRemoteAction,
  WorkspaceGitRemoteActionResult,
  WorkspaceGitRestoreResult,
  WorkspaceGitStatusResult,
} from '@velaros-ai/workspace/contracts'

import type { ModSettingsDeclaration } from './desktopModSettingsContracts'
import type { ModShellContributionDeclaration } from './desktopModShellContracts'

export interface SystemDefaultEditorOption {
  id: SystemDefaultEditorId
  label: string
  available: boolean
  applicationPath: Nullable<string>
  commandPath: Nullable<string>
  iconDataUrl: Nullable<string>
}

export interface SystemBrowserSiteChangedEvent {
  sessionId: string
  overview: SystemOverview
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
}

/** 模型或主进程修改受控页面 viewport 后推送给可见浏览器工作区。 */
export interface SystemBrowserViewportChangedEvent {
  sessionId: string
  viewport: BrowserViewportOptions
  changedAt: number
}

export interface SystemWorkspaceRootsChangedEvent {
  sessionId: string
  overview: SystemOverview
}

export interface SystemWorkspaceFilesChangedEvent {
  kind: 'velaros.systemWorkspaceFilesChanged'
  source?: 'filesystem-watch' | 'file-change-transaction'
  rootPath: string
  paths: string[]
  sessionIds: string[]
  changedAt: number
}

export type SystemBackgroundTasksChangedKind = 'recorded' | 'terminated'

export interface SystemBackgroundTasksChangedEvent {
  kind: 'velaros.systemBackgroundTasksChanged'
  changeKind: SystemBackgroundTasksChangedKind
  sessionId: Nullable<string>
  taskIds: string[]
  changedAt: number
}

export interface SystemWindowScreenshotResult {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface SystemRelaunchAppRequest {
  reason?: LooseOptional<string>
}

export interface SystemSessionRequest {
  sessionId: string
}

export interface SystemBrowserPageRuntimeRequest extends SystemSessionRequest {
  browserScopeId?: LooseOptional<string>
}

export interface SystemBrowserWorkspaceArtifactsRequest extends SystemSessionRequest {
  kind?: BrowserWorkspaceArtifactKind
  limit?: number
}

export interface SystemBrowserUserScriptsRequest extends SystemSessionRequest {
  request: BrowserUserScriptManageRequest
}

export interface SystemBrowserWorkspaceFileRequest extends SystemSessionRequest {
  /** 当前站点工作区内的相对路径，或由 browser_files 返回的绝对路径。 */
  path: string
  /** Renderer 预览的字符上限；Host 仍会施加硬上限。 */
  maxChars?: number
}

export interface SystemBrowserRecipeSkeletonPreviewRequest extends SystemSessionRequest {
  path: string
}

export interface SystemBrowserSaveRecipeStepRequest extends SystemSessionRequest {
  selection: BrowserElementSelection
  stepKind?: BrowserRecipeSkeletonStepKind
  recipePath?: string
}

export interface SystemBrowserSaveRecipeStepResult {
  recipePath: string
  stepId: string
  stepCount: number
}

export interface SystemBrowserPagePresentationRequest extends SystemBrowserPageRuntimeRequest {
  webContentsId: number
  navigationHistory?: BrowserNavigationHistoryRestore
}

export interface SystemExternalBrowserPageLaunchRequest extends SystemBrowserPageRuntimeRequest {
  url?: string
  executablePath?: string
  userDataDir?: string
  profileDirectory?: string
  useRealKeychain?: boolean
  args?: string[]
  timeoutMs?: number
}

export interface SystemBrowserPageNavigationRequest
  extends SystemBrowserPageRuntimeRequest, BrowserPageNavigationOptions {}

export interface SystemBrowserViewportRequest
  extends SystemBrowserPageRuntimeRequest, BrowserViewportOptions {}

export interface SystemBrowserSiteRequest extends SystemSessionRequest {
  url: string
}

export interface SystemBrowserScreenshotRequest
  extends SystemBrowserPageRuntimeRequest, BrowserCaptureScreenshotOptions {}

/** 活动根切换语义：`project` 写入项目 roots。 */
export type SystemWorkspaceRootScope = 'project'

export interface SystemWorkspaceRootAddOptions {
  /** 默认添加后激活；恢复持久化 roots 时可关闭，避免抢占当前活动工作区。 */
  activate?: boolean
}

export interface SystemWorkspaceRootMutationRequest extends SystemSessionRequest {
  path: string
  scope?: SystemWorkspaceRootScope
  activate?: boolean
}

export interface SystemWorkspaceGitCommitRequest extends SystemSessionRequest {
  locale?: AppLocale
  message?: string
  paths?: string[]
}

export interface SystemWorkspaceGitCommitMessageRequest extends SystemSessionRequest {
  locale?: AppLocale
  paths?: string[]
}

export interface SystemWorkspaceGitDiffRequest
  extends SystemSessionRequest, WorkspaceGitDiffOptions {
  rootPath?: string
}

export interface SystemWorkspaceGitFileAtCommitRequest extends SystemSessionRequest {
  rootPath?: string
  commitSha: string
  path: string
}

export interface SystemWorkspaceGitSwitchBranchRequest extends SystemSessionRequest {
  branch: string
  create?: boolean
  startPoint?: string
  locale?: AppLocale
}

export interface SystemWorkspaceGitCreateBranchRequest extends SystemSessionRequest {
  branch: string
}

export interface SystemWorkspaceGitInitializeRepositoryRequest extends SystemSessionRequest {}

export interface SystemWorkspaceGitLogRequest
  extends SystemSessionRequest, WorkspaceGitLogOptions {}

export interface SystemWorkspaceGitFileActionRequest extends SystemSessionRequest {
  action: WorkspaceGitFileAction
  path: string
}

export interface WorkspaceGitRemoteActionOptions {
  githubToken?: string
  privateKeyPath?: string
  sshKeyPath?: string
}

export interface SystemWorkspaceGitActionRequest extends SystemSessionRequest {
  action: WorkspaceGitRemoteAction
  githubToken?: string
  privateKeyPath?: string
  sshKeyPath?: string
}

/** 在指定绝对路径（如开发工作台 worktree）下读取 Git 摘要。 */
export interface SystemWorkspaceGitSummaryAtPathRequest extends SystemSessionRequest {
  rootPath: string
}

export interface SystemWorkspaceGitSummary {
  rootPath: Nullable<string>
  repository: boolean
  checkedAt: number
  status: Nullable<WorkspaceGitStatusResult>
  branches: WorkspaceGitBranch[]
  lineStats: WorkspaceGitLineStats
}

/** 当前会话内所有已注册 user root 的 Git 摘要列表。 */
export interface SystemWorkspaceGitSummariesResult {
  summaries: SystemWorkspaceGitSummary[]
  /** 当前活跃 user root 的摘要，从 summaries 中派生，不存在则为 null。 */
  activeSummary: Nullable<SystemWorkspaceGitSummary>
}

/** 顶栏 +/- 等轻量展示：只统计 lineStats，不拉完整 status / branches。 */
export interface SystemWorkspaceGitLineStatsSnapshot {
  rootPath: Nullable<string>
  repository: boolean
  checkedAt: number
  lineStats: WorkspaceGitLineStats
  branch: Nullable<string>
}

export interface SystemWorkspaceGitCommitResult {
  rootPath: string
  commit: WorkspaceGitCommitResult
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitCommitMessageResult {
  rootPath: string
  message: Nullable<string>
}

export interface SystemWorkspaceGitDiffResult extends WorkspaceGitDiffResult {
  rootPath: string
}

export interface SystemWorkspaceGitFileAtCommitResult {
  rootPath: string
  content: string
}

export interface SystemWorkspaceGitSwitchBranchResult {
  rootPath: string
  previousBranch: Nullable<string>
  branch: string
  autoCommit: Nullable<WorkspaceGitCommitResult>
  restoredAutoCommit: Nullable<WorkspaceGitRestoreResult>
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitCreateBranchResult {
  rootPath: string
  currentBranch: Nullable<string>
  branch: string
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitInitializeRepositoryResult {
  rootPath: string
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitLogResult {
  rootPath: string
  checkedAt: number
  commits: WorkspaceGitLogEntry[]
}

export interface SystemWorkspaceGitFileActionResult {
  rootPath: string
  fileAction: WorkspaceGitFileActionResult
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitActionResult {
  rootPath: string
  action: WorkspaceGitRemoteActionResult
  summary: SystemWorkspaceGitSummary
}

export interface SystemPathActionRequest extends SystemSessionRequest {
  path: string
  editor?: SystemDefaultEditorId
}

export interface SystemLocalAttachmentFileRequest extends SystemSessionRequest {
  path: string
  name?: string
  mediaType?: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileResult {
  path: string
  name: string
  mediaType: string
  size: number
  lastModified: number
  data: Uint8Array
}

export interface SystemLocalAttachmentFileWriteRequest extends SystemSessionRequest {
  path: string
  content: string
  expectedSize?: number
  expectedLastModified?: number
}

export interface SystemLocalAttachmentFileWriteResult {
  path: string
  size: number
  lastModified: number
}

export interface SystemOpenPathOptions {
  editor?: SystemDefaultEditorId
}

export interface SystemFileChangeRequest extends SystemSessionRequest {
  changeId: string
  path?: string
}

export interface SystemFileChangePreviewResult {
  changeId: string
  rootPath?: string
  path: string
  created: boolean
  /** true 表示该事务应用后删除了这个路径；持久化补偿回放需要区分删除与写成空文件。 */
  deleted?: boolean
  rolledBack: boolean
  /**
   * false 表示该 diff 快照只用于展示，不能通过实时事务或持久化补偿事务回退/恢复。
   */
  revertAvailable?: boolean
  beforeContent: string
  afterContent: string
}

export interface SystemRollbackFileChangeResult {
  changeId: string
  path: string
  rolledBack: boolean
  alreadyRolledBack: boolean
}

export interface SystemRestoreFileChangeResult {
  changeId: string
  path: string
  rolledBack: boolean
  alreadyRestored: boolean
}
export interface SystemSessionBackgroundTasksTerminateRequest {
  sessionId: string
  force?: boolean
}

export interface SystemSessionBackgroundTasksTerminateResult {
  sessionId: string
  requestedCount: number
  terminatedCount: number
  results: SystemBackgroundTaskTerminateResult[]
}

/** pack 在设置页的四态：加载 / 部分加载（有轴缺席） / 拒载 / 未装载（含被停用）。 */
export type SystemModStatus = 'active' | 'partial' | 'rejected' | 'inactive'

export interface SystemModPackDescriptor {
  id: string
  kind: 'system' | 'user' | 'contrib'
  /** manifest `module.displayName`；缺省时回落 id。设置页的「来自 <mod>」来源标注取此值。 */
  displayName: string
  version: string
  enabled: boolean
  provides: readonly string[]
  specifier: string
  /** provides 含 `velaros.agent`，即该 pack 走 Agent 领域 Loader。 */
  agentAxis: boolean
  /**
   * 信任级（领域 Loader 判定：`bundled-official` / `marketplace-signed` / `local-dev` …）。
   *
   * 未激活的 pack 为空串。壳按它判 T3 原生档的节点位（见 desktopModShellContracts 的
   * `ModShellNativeTierTrustLevels`）——载荷级的放行早在主进程解析期判完，这一位是渲染侧的第二道。
   */
  trust: string
  status: SystemModStatus
  /** 已落地的贡献轴。 */
  activeAxes: readonly string[]
  /** 宿主无落点被裁剪的轴（partial 的原因）。 */
  absentAxes: readonly string[]
  /** 已装载但宿主还没接到消费面的轴。 */
  unroutedAxes: readonly string[]
  contributionCount: number
  /** 拒载 / 跳过原因（可读诊断正文）。 */
  reasons: readonly string[]
  /**
   * 该 mod 声明的设置分区（`ui.settings` 由产品壳解析，见 desktopModSettingsContracts）。
   *
   * **装了才出现**（蓝图 §3.5 修订第 2 条）：只有 `active` / `partial` 的 mod 才带此字段，
   * 停用 / 拒载的 mod 恒为 null——设置区因此随激活态增删，而**落盘值一律不清**
   * （orphaned-but-preserved，§3.7）。「看不见」与「被删掉」是两件事。
   */
  settings: Nullable<ModSettingsDeclaration>
  /**
   * 该 mod 声明的壳 UI 贡献（`ui.dock` / `ui.actions` / `ui.sidePanels`，见
   * desktopModShellContracts）。
   *
   * 与 {@link SystemModPackDescriptor.settings} 同一条「装了才出现」语义：只有 `active` /
   * `partial` 的 mod 才带声明，停用 / 拒载恒为 null——三轴注册项随激活态增删。
   */
  shellContributions: Nullable<ModShellContributionDeclaration>
}

export interface SystemModOverview {
  /** 本地 pack 清单读到了。 */
  registryAvailable: boolean
  /** 清单不可读或领域轴未装载时的降级说明。 */
  degradedReason: Nullable<string>
  packs: readonly SystemModPackDescriptor[]
  /** 随包 mod（不经 pack 注册表，恒加载）。 */
  bundled: readonly SystemModPackDescriptor[]
  /** 注册表 generation，用于诊断装载轮次。 */
  generation: number
}

export interface SystemSetModEnabledRequest {
  id: string
  enabled: boolean
}

export interface SystemSetModEnabledResult {
  ok: boolean
  /** 进程内重新装载没接住（拒载 / 不在清单里）才为真，此时要重启才生效。 */
  reloadRequired: boolean
}

export interface SystemInstallModFromDirectoryRequest {
  /** 缺省时由主进程弹目录选择器。 */
  directory?: string
}

export interface SystemInstallModResult {
  packId: string
  reloadRequired: boolean
}

export interface SystemUninstallModRequest {
  id: string
  /**
   * 两段式卸载第二段的数据裁决（蓝图 §3.7）：默认 false = 解除登记但保留盘上产物；
   * 用户显式确认清理才置 true 删除产物。永不静默硬删。
   */
  clearData?: boolean
}

export interface SystemUninstallModResult {
  id: string
  /** 是否保留了盘上产物（clearData=false 时为真）。 */
  preserved: boolean
}

export interface SystemRollbackModRequest {
  id: string
}
