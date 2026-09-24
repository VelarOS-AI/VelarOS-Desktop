/** Desktop System IPC contracts. */

import type { ModSettingsDeclaration } from './desktopModSettingsContracts'
import type { ModShellContributionDeclaration } from './desktopModShellContracts'
import type { DesktopSessionRequest } from './desktopSpaceContracts'

/**
 * 后台任务、命令输出、路径打开与工具安装的数据形状，原先借用旧 `@velaros-ai/system` 包的契约。
 *
 * 对应的主进程实现已随旧包断开（通道见 `scripts/checks/ipcDisconnectedChannels.json`）；当前
 * Platform 的后继是 `@velaros-ai/velaros/shell/contracts` 的 Shell* 类型，接回时对照它重新定形。
 */

export interface SystemBackgroundTaskQueryOptions {
  /** 对后台任务完整命令行做不区分大小写的包含匹配，在 limit 截断前过滤。 */
  filter?: string
  /** 匹配结果数量上限；默认 50。 */
  limit?: number
  taskId?: string
  sessionId?: string
  sessionIds?: string[]
  onlyRunning?: boolean
}

export interface SystemBackgroundTaskRecord {
  exitCode?: LooseOptional<number>
  signal?: LooseOptional<string>
  finishedAt?: number
  cleanupIncomplete?: boolean
  id: string
  runId: string
  sessionId: Nullable<string>
  scope: SystemCommandScope
  command: string
  cwd: string
  pid: number
  logPath: Nullable<string>
  ports: number[]
  reason: Nullable<string>
  terminateCommand: Nullable<string>
  forceTerminateCommand: Nullable<string>
  fallbackTerminateCommand: Nullable<string>
  requested: boolean
  autoStarted: boolean
  startedAt: number
  updatedAt: number
  status: SystemBackgroundTaskStatus
  recentOutput: Nullable<string>
}

export type SystemCommandScope = 'system' | 'project'

export type SystemBackgroundTaskStatus = 'running' | 'exited' | 'unknown'

export interface SystemBackgroundTaskTerminateRequest {
  taskId: string
  sessionId?: string
  force?: boolean
}

export interface SystemBackgroundTaskTerminateResult {
  taskId: string
  sessionId: Nullable<string>
  pid: number
  signal: 'SIGTERM' | 'SIGKILL'
  statusBefore: SystemBackgroundTaskStatus
  statusAfter: SystemBackgroundTaskStatus
  terminated: boolean
  message: string
}

export interface SystemCommandOutputCapture {
  status: 'complete' | 'truncated' | 'failed'
  encoding: 'utf-8'
  totalBytes: number
  storedBytes: number
  omittedBytes: number
  decodeErrors: number
  error?: string
}

export interface SystemOpenPathResult {
  path: string
  opened: boolean
  editor?: SystemDefaultEditorId
  application?: string
}

export type SystemDefaultEditorId =
  | 'velaros-light'
  | 'system'
  | 'visual-studio-code'
  | 'cursor'
  | 'windsurf'
  | 'trae'
  | 'zed'
  | 'webstorm'
  | 'sublime-text'

export interface SystemProcessConfinementEvidence {
  mode: SystemProcessConfinementMode
  enforcement: SystemProcessConfinementEnforcement
  backend: SystemProcessConfinementBackend
  reason: string
  /** 受约束模式下真实批准的写根；`danger-full-access` 为空表示不采用 allowlist。 */
  writableRoots: string[]
}

export type SystemProcessConfinementMode = 'read-only' | 'workspace-write' | 'danger-full-access'

export type SystemProcessConfinementEnforcement = 'none' | 'partial' | 'full'

export type SystemProcessConfinementBackend = 'none' | 'bubblewrap' | 'seatbelt' | 'host'

export interface SystemRevealPathResult {
  path: string
  revealed: boolean
}

export interface SystemShellDescriptor {
  kind: SystemShellKind
  name: string
  shellPath: string
  args: string[]
  readiness: 'detected' | 'ready'
  version: Nullable<string>
  recommendation: Nullable<SystemShellRecommendation>
}

export type SystemShellKind = 'git-bash' | 'pwsh' | 'powershell' | 'cmd' | 'posix'

export interface SystemShellRecommendation {
  code: 'INSTALL_GIT_BASH'
  message: string
  url: string
}

export interface SystemShellEnvironmentRefreshResult {
  shell: string
  variableCount: number
  refreshedAt: number
  runtime?: SystemShellDescriptor
  revision?: string
}

export interface SystemToolInstallRequest {
  suggestionId: string
}

export interface SystemToolInstallResult {
  suggestion: SystemToolInstallSuggestion
  installCommand: Nullable<string>
  commandResult: Nullable<SystemCommandResult>
  installed: boolean
  path: Nullable<string>
  message: string
}

export interface SystemToolInstallSuggestion {
  id: string
  toolId: string
  label: string
  command: string
  packageName: string
  reason: string
  installCommand: Nullable<string>
  installAvailable: boolean
  detectedAt: number
  triggeredBy: {
    scope: 'project' | 'system'
    command: string
  }
  alternatives?: SystemToolInstallAlternative[]
}

export interface SystemToolInstallAlternative {
  id: string
  label: {
    'zh-CN': string
    'en-US': string
  }
  description: {
    'zh-CN': string
    'en-US': string
  }
  draft: {
    'zh-CN': string
    'en-US': string
  }
}

export interface SystemCommandResult {
  command: string
  cwd: string
  exitCode: Nullable<number>
  signal: Nullable<string>
  stdout: string
  stderr: string
  logPath?: string
  durationMs: number
  timedOut: boolean
  aborted: boolean
  truncated: boolean
  capture?: SystemCommandOutputCapture
  shell?: SystemShellDescriptor
  cleanupIncomplete?: boolean
  ownership?: {
    backend: 'windows-job' | 'process-tree'
    parentDeathCleanup: boolean
    reason: string
  }
  outputWindow?: SystemCommandOutputWindow
  outputContinuation?: SystemCommandOutputContinuation
  success: boolean
  /** 缺席仅用于兼容旧宿主；新执行器必须报告真实的进程约束事实。 */
  confinement?: SystemProcessConfinementEvidence
  backgroundProcess?: SystemBackgroundProcessInfo
  verification: SystemVerificationSummary
  systemToolSuggestion?: LooseOptional<SystemToolInstallSuggestion>
}

export interface SystemCommandOutputWindow {
  /** 返回窗口保留完整输出的末尾，而不是开头。 */
  retained: 'tail'
  /** false 表示整体输出更长；不影响已返回末尾窗口的真实性。 */
  complete: boolean
  /** 进程结束后窗口的末端与完整输出末端一致。 */
  endPreserved: true
}

export interface SystemCommandOutputContinuation {
  /** 完整输出由会话内部终端日志管理，不是普通工作区文件。 */
  kind: 'session-terminal-log'
  /** 交给会话终端输出召回能力的稳定查询词。 */
  query: string
  /** 可直接执行的召回工具，避免把系统命令误交给 job:*。 */
  tool: 'context:recall'
  args: {
    query: string
    kind: 'terminal'
  }
}

export interface SystemBackgroundProcessInfo {
  taskId: Nullable<string>
  sessionId: Nullable<string>
  pid: Nullable<number>
  logPath: Nullable<string>
  ports: number[]
  reason: Nullable<string>
  terminateCommand: Nullable<string>
  forceTerminateCommand: Nullable<string>
  fallbackTerminateCommand: Nullable<string>
  requested: boolean
  autoStarted: boolean
  /** 精确查询该系统后台任务状态；不能交给内核 job:* 工具。 */
  statusContinuation?: {
    tool: 'system:list-tasks'
    args: {
      taskId: string
    }
  }
}

export interface SystemVerificationSummary {
  kind: 'build' | 'lint' | 'test' | 'typecheck' | 'unknown'
  status: 'aborted' | 'failed' | 'passed' | 'timed-out' | 'unknown'
  issues: string[]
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

export interface SystemPathActionRequest extends DesktopSessionRequest {
  path: string
}

export interface SystemLocalAttachmentFileRequest extends DesktopSessionRequest {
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

export interface SystemLocalAttachmentFileWriteRequest extends DesktopSessionRequest {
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

/**
 * 这个 pack 该不该对普通用户露面 —— **壳持有，mod 不能自己声明**。
 *
 * `internal` = 随包且未被壳标为可选，即基础设施：用户没有决策要做，注册表里不该占版面
 * （用户原话「系统内部的这些模块不要对外进行展示」）。`user` = 用户装的，或随包但被壳
 * 显式标为**可选能力**的官方扩展——必须露出来，否则打包版里
 * 根本没有启停入口。
 *
 * 判据是壳的**显式可选位**，不是「出厂默认开不开」。Browser 虽由发布清单决定是否随包，
 * 但作为内置实验工作区明确归 internal；可选位的落点在 Desktop 随包注册侧
 * （`Composition` 的 `OptionalBundledModIds`）。
 *
 * 永不让 mod 自报：恶意 mod 会自称 internal 把自己藏起来。
 */
export type SystemModVisibility = 'internal' | 'user'

export interface SystemModPackDescriptor {
  id: string
  kind: 'system' | 'user' | 'contrib'
  /** manifest `module.displayName`；缺省时回落 id。设置页的「来自 <mod>」来源标注取此值。 */
  displayName: string
  /** 壳派生的露面档；见 {@link SystemModVisibility}。 */
  visibility: SystemModVisibility
  /**
   * manifest 的一句话说明与发布者；取不到时是**空串**（不是占位文案）。
   *
   * 这两个字段此前根本没过 IPC——Mod 注册表因此只能把版本、四态、轴账目、诊断原文
   * join 成一条 `·` 长串塞进描述位。展示层遇空串应当**整行不渲染**，不要显示「暂无描述」。
   */
  description: string
  publisher: string
  version: string
  enabled: boolean
  provides: readonly string[]
  specifier: string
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
  /**
   * 缺席轴里「宿主还没接线」的那一档（`desktop.mod.axis-unrouted`）。
   *
   * 与 {@link SystemModPackDescriptor.absentAxes} 分列是因为对 mod 作者的行动含义不同：
   * 缺席可能是宿主形态决定的（这个壳就是没有这条轴），未接线是「Desktop 还没接、将来会接」。
   * 设置页用 `settings.modsAxesUnrouted` 显示这一档，不与「缺席轴」混成一句话。
   */
  unroutedAxes: readonly string[]
  contributionCount: number
  /**
   * 逐轴贡献条目数（只含真落地的轴；缺席轴不出现，**不记 0**）。
   *
   * 「16 项贡献」这一个总数说不清一个 mod 到底带来了什么。Mods 管理页按
   * 「工具 6 · 工具类别 4 · 空间 1」逐类铺开，用的就是这份账。
   */
  contributionsByAxis: Readonly<Record<string, number>>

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
   * 该 mod 声明的壳 UI 贡献（`ui.dock` / `ui.actions` / `ui.sidePanels` / `ui.pages`，见
   * desktopModShellContracts）。
   *
   * 与 {@link SystemModPackDescriptor.settings} 同一条「装了才出现」语义：只有 `active` /
   * `partial` 的 mod 才带声明，停用 / 拒载恒为 null——壳注册项随激活态增删。
   */
  shellContributions: Nullable<ModShellContributionDeclaration>
  /**
   * 该 mod 已获用户授权的 Ring 0 权限位（`kernel` 侧 manifest.permissions 的子集）。
   *
   * 与 `settings` / `shellContributions` 的「装了才出现」**不同**：授权是安全事实，停用 / 拒载
   * 也照列——用户必须能看见「这个我停掉的 mod 手上还攥着 fs:write」并当场撤销。空数组 =
   * 一位都没授权（Ring 0 默认 deny），不是"未知"。
   */
  grantedPermissions: readonly string[]
  /** 当前版本声明的 Ring 0 权限；设置页只据激活 Mod 的声明注册对应系统权限。 */
  declaredPermissions: readonly string[]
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

export type SystemOfficialModMarketInstallState = 'not-installed' | 'installed' | 'update-available'

export interface SystemOfficialModMarketEntry {
  id: string
  displayName: string
  description: string
  version: string
  installedVersion: Nullable<string>
  installState: SystemOfficialModMarketInstallState
}

export interface SystemOfficialModMarketCatalog {
  generatedAt: number
  available: boolean
  entries: readonly SystemOfficialModMarketEntry[]
}

export interface SystemDownloadOfficialModRequest {
  id: string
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

export type SystemModPermissionRisk = 'standard' | 'sensitive' | 'high'

export interface SystemModPermissionRequestDescriptor {
  id: string
  label: string
  description: string
  risk: SystemModPermissionRisk
}

export interface SystemModArchiveFinding {
  severity: 'info' | 'warning' | 'blocking'
  code: string
  message: string
}

export interface SystemScanModArchiveRequest {
  /** 拖拽由 preload 解析成本地绝对路径；缺省时主进程弹 `.velarmod` 文件选择器。 */
  path?: string
}

/** `.velarmod` 扫描完成后的只读信任确认快照。 */
export interface SystemModArchiveScanReport {
  scanId: string
  digest: string
  fileName: string
  archiveBytes: number
  expandedBytes: number
  fileCount: number
  mod: {
    id: string
    version: string
    displayName: string
    description: string
    publisher: string
  }
  trust: {
    kind: 'marketplace-signed' | 'user-imported'
    label: string
    signatureKeyId: Nullable<string>
  }
  permissions: readonly SystemModPermissionRequestDescriptor[]
  contributions: Readonly<Record<string, number>>
  findings: readonly SystemModArchiveFinding[]
  installable: boolean
}

export interface SystemInstallScannedModArchiveRequest {
  scanId: string
  /** 绑定用户看到的那一份实物；文件在弹窗期间被替换时安装必须失败。 */
  digest: string
  /** 未签名外部包必须为 true；主进程不信任界面禁用态代替用户确认。 */
  trustConfirmed: boolean
  /** 只允许为扫描报告列出的权限子集；主进程会再次复核。 */
  grantedPermissions: readonly string[]
  /** 缺省 true；允许导入但暂不启用。 */
  enable?: boolean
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

/**
 * 撤销一个 mod 的一位 Ring 0 权限。
 *
 * 粒度与授权一致（per-mod × per-权限位）：撤销一位不影响同 mod 的其它位，也不影响别的 mod。
 * 撤销后该 mod 下次用到这一位会重新弹授权询问——这是「有出路」的另一半，
 * 用户点错了同意不该是不可逆的。
 */
export interface SystemRevokeModPermissionRequest {
  modId: string
  permission: string
}

export interface SystemRevokeModPermissionResult {
  /** 该二元组此前确实存在授权（false = 本来就没授权，幂等 no-op）。 */
  revoked: boolean
  /** 撤销后该 mod 剩余的已授权位。 */
  remaining: readonly string[]
}
