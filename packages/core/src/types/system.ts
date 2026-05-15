import type { SystemSkillsConfig } from './skill'
import type {
  AgentExperienceMode,
  AutoVerificationMode,
  TeamModelMatrix,
  TeamStrategy,
} from './team'
import type { ToolCategoryId } from './tool'
import type {
  WorkspaceCommandResult,
  WorkspaceFileEntry,
  WorkspaceGitBranch,
  WorkspaceGitCommitResult,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitLineStats,
  WorkspaceGitLogEntry,
  WorkspaceGitLogOptions,
  WorkspaceGitRemoteAction,
  WorkspaceGitRemoteActionResult,
  WorkspaceGitRestoreResult,
  WorkspaceGitStatusResult,
  WorkspacePathMatchMode,
  WorkspaceSearchMatch,
  WorkspaceVerificationSummary,
} from './workspace'

export type AppLocale = 'zh-CN' | 'en-US'

export interface AppOpenWorkbenchWindowRequest {
  projectId?: string | null
  projectName?: string | null
}

export type ChatProviderId =
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'xai'
  | 'qwen'
  | 'moonshot'
  | 'zhipu'
  | 'mistral'
  | 'minimax'
  | 'groq'
  | 'volcengine'
  | 'ollama'
  | 'lmstudio'
  | 'airjelly'
  | 'custom'
export type EmbeddingProviderTarget = 'auto' | 'chat-config' | ChatProviderId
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
export type BuiltInAgentRoleId = 'chat' | 'operator' | 'architect' | 'coder' | 'browser'
export type AgentRoleId = BuiltInAgentRoleId | 'solo-agent'
export type AgentRoleWorkspacePolicy = 'ignore' | 'prefer' | 'require'
export type WorkflowType = 'chat' | 'system-task' | 'coding-task' | 'architecture-task'
export type AgentRoleExpectedOutputKind = 'conversation' | 'task-result' | 'plan' | 'implementation'

export interface AgentRoleProfileConfig {
  id: AgentRoleId
  label: string
  description: string
  systemPrompt: string
  skillMarkdown: string
  toolNames: string[]
  workspacePolicy: AgentRoleWorkspacePolicy
  allowedNextRoles?: AgentRoleId[]
}

export interface AgentDelegationContract {
  title: string
  objective: string
  targetRoleId: AgentRoleId
  authorizedContext?: string
  authorizedToolCategories: ToolCategoryId[]
  expectedOutput: AgentRoleExpectedOutputKind
  canDelegateFurther: boolean
  delegatedByRoleId: AgentRoleId
  identity?: string
}

export interface AgentProviderRuntimeConfig {
  provider: ChatProviderId
  enabled: boolean
  apiKey: string
  baseURL: string
  defaultModel: string
  adapter?: AgentProviderAdapterConfig | null
}

export interface AgentProviderAdapterConfig {
  kind: 'js'
  providerId: string
  filename: string
  source: string
}

export interface OpenRouterRoutingConfig {
  useFreeModelsForDebug: boolean
}

export type OpenRouterProviderSortMode = 'price' | 'throughput' | 'latency'
export type OpenRouterProviderSortPartition = 'model' | 'none'

export interface OpenRouterProviderSortPreference {
  by: OpenRouterProviderSortMode
  partition?: OpenRouterProviderSortPartition
}

export interface OpenRouterProviderRoutingPreferences {
  sort?: OpenRouterProviderSortMode | OpenRouterProviderSortPreference
  allow_fallbacks?: boolean
  require_parameters?: boolean
  data_collection?: 'allow' | 'deny'
  only?: string[]
  ignore?: string[]
}

export interface OpenRouterModelRequestOptions {
  allowedModels?: string[]
  useFreeModelsForDebug?: boolean
  providerPreferences?: OpenRouterProviderRoutingPreferences
}

export interface ModelRequestOptions {
  openRouter?: OpenRouterModelRequestOptions
}

export interface MemoryEmbeddingConfig {
  provider: EmbeddingProviderTarget
  model: string
}

export interface SystemMemoryConfig {
  /** Allow the agent to proactively save reusable memories without an explicit user command. */
  autoMemoryEnabled: boolean
}

export interface SystemPermissionConfig {
  /** Auto-approve confirmation prompts; this does not grant browser or tool permissions. */
  allowFullAccess: boolean
  /** @deprecated Always true; kept only for compatibility with persisted configs. */
  allowShellEnvironmentRefresh: boolean
  /** @deprecated Always true; kept only for compatibility with persisted configs. */
  allowBackgroundCommandStart: boolean
}

export interface SystemProjectDiscoveryConfig {
  scanRoots: string[]
  maxDepth: number
  excludeNames: string[]
}

export interface ProviderModelCatalogEntry {
  id: string
  label: string
  contextWindow?: number
}

export interface ProviderModelCatalog {
  provider: ChatProviderId
  source: 'remote' | 'preset'
  models: ProviderModelCatalogEntry[]
  fetchedAt: number
  error?: string | null
}

export interface PromptSegmentOverride {
  id: string
  enabled: boolean
  reason: string | null
  updatedAt: number
}

export interface SystemPromptConfig {
  segmentOverrides: PromptSegmentOverride[]
}

export interface SystemConfig {
  agentExperienceMode: AgentExperienceMode
  teamStrategy: TeamStrategy
  autoVerificationMode: AutoVerificationMode
  defaultEditor: SystemDefaultEditorId
  maxSteps: number
  teamModelMatrix: TeamModelMatrix
  disabledToolNames: string[]
  permissions: SystemPermissionConfig
  projectDiscovery: SystemProjectDiscoveryConfig
  skills: SystemSkillsConfig
  prompt: SystemPromptConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  memoryEmbedding: MemoryEmbeddingConfig
  memory: SystemMemoryConfig
}

export interface RendererPreferences {
  locale: AppLocale
  debugFeaturesEnabled: boolean
  showTranslationKeys: boolean
}

export interface BrowserSiteContext {
  url: string
  workspaceRoot: string
}

export interface BrowserNavigationHistoryEntry {
  url: string
  title?: string | null
  pageState?: string | null
}

export interface BrowserNavigationHistoryRestore {
  entries: BrowserNavigationHistoryEntry[]
  index?: number
}

export type BrowserWorkspaceArtifactKind = 'page' | 'recipe' | 'extract' | 'note' | 'run'
export type BrowserWorkspaceArtifactFormat = 'json' | 'text' | 'markdown' | 'html'

export interface BrowserWorkspaceManifest {
  version: 1
  siteUrl: string
  siteOrigin: string | null
  workspaceRoot: string
  directories: Record<BrowserWorkspaceArtifactKind, string>
  createdAt: number
  lastActivatedAt: number
}

export interface BrowserWorkspaceArtifactRecord {
  kind: BrowserWorkspaceArtifactKind
  format: BrowserWorkspaceArtifactFormat
  path: string
  relativePath: string
  bytes: number
  savedAt: number
}

export interface BrowserWorkspaceArtifactListItem {
  kind: BrowserWorkspaceArtifactKind
  type: 'file' | 'directory'
  path: string
  relativePath: string
  name: string
}

export interface BrowserWorkspaceArtifactsOverview {
  browserContext: BrowserSiteContext
  manifest: BrowserWorkspaceManifest
  artifacts: BrowserWorkspaceArtifactListItem[]
}

export interface BrowserPageHeading {
  level: number
  text: string
}

export interface BrowserElementTargetHint {
  css: string | null
  role: string | null
  text: string | null
  name: string | null
  attributes: Record<string, string>
}

export interface BrowserPageLink {
  text: string
  href: string
  target: BrowserElementTargetHint | null
}

export interface BrowserPageAction {
  text: string
  role: 'button' | 'submit' | 'link'
  target: BrowserElementTargetHint | null
}

export interface BrowserPageFormField {
  label: string
  type: string
  name: string | null
  placeholder: string | null
  required: boolean
  target: BrowserElementTargetHint | null
}

export interface BrowserRecipeSkeletonLink {
  text: string
  href: string
  target: BrowserElementTargetHint | null
}

export type BrowserRecipeSkeletonStepKind =
  | 'review_page'
  | 'review_section'
  | 'click_action'
  | 'fill_field'
  | 'follow_link'
  | 'extract_links'

export interface BrowserRecipeSkeletonStepInput {
  name: string
  label: string
  type: string
  required: boolean
}

export interface BrowserRecipeSkeletonStep {
  id: string
  kind: BrowserRecipeSkeletonStepKind
  title: string
  instruction: string
  heading?: string
  href?: string
  text?: string
  target?: BrowserElementTargetHint | null
  input?: BrowserRecipeSkeletonStepInput
  /** C2: 条件表达式，支持 {{inputName}} 占位符；运行时求値为空字符串时跳过此步骤 */
  condition?: string
  /** C2: 失败时最多重试次数（每次间隔 300ms），不填或 0 表示不重试 */
  retryCount?: number
}

export interface BrowserRecipeSkeleton {
  version: 1
  url: string
  title: string
  summary: string
  sourceSnapshotPath: string | null
  sectionHeadings: string[]
  primaryLinks: BrowserRecipeSkeletonLink[]
  inputs: BrowserRecipeSkeletonStepInput[]
  suggestedSteps: BrowserRecipeSkeletonStep[]
  generatedAt: number
}

export interface BrowserRecipeSkeletonPreview {
  path: string
  url: string
  title: string
  summary: string
  inputs: BrowserRecipeSkeletonStepInput[]
  stepCount: number
  requiredInputNames: string[]
  optionalInputNames: string[]
  generatedAt: number
}

export interface BrowserInspectPageOptions {
  maxTextChars?: number
  includeHtml?: boolean
  maxHtmlChars?: number
  maxElements?: number
  /** E1: 设置后在 did-finish-load 后额外等待网络空闲；单位毫秒，也可传 true 使用默认 500ms */
  waitForNetworkIdle?: number | true
}

export interface BrowserPageInspection {
  url: string
  title: string
  metaDescription: string | null
  text: string
  textTruncated: boolean
  html?: string
  htmlTruncated?: boolean
  headings: BrowserPageHeading[]
  links: BrowserPageLink[]
  actions: BrowserPageAction[]
  formFields: BrowserPageFormField[]
  capturedAt: number
}

export interface BrowserCaptureScreenshotOptions {
  path?: string
  width?: number
  height?: number
}

export interface BrowserScreenshotArtifact {
  url: string
  path: string
  relativePath: string
  width: number
  height: number
  bytes: number
  capturedAt: number
}

export type BrowserTargetActionKind = 'click' | 'fill'

export interface BrowserTargetActionOptions {
  action: BrowserTargetActionKind
  target: BrowserElementTargetHint
  value?: string
}

export interface BrowserTargetActionResult {
  action: BrowserTargetActionKind
  url: string
  matched: boolean
  selector: string | null
  text: string | null
  capturedAt: number
}

export type BrowserPageNavigationAction = 'back' | 'forward' | 'reload' | 'goto'

export interface BrowserPageNavigationOptions {
  action: BrowserPageNavigationAction
  url?: string
}

export interface BrowserPageNavigationResult {
  action: BrowserPageNavigationAction
  navigated: boolean
  url: string
  title: string | null
  canGoBack: boolean
  canGoForward: boolean
  capturedAt: number
}

export type BrowserPageScrollDirection = 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom'

export interface BrowserPageScrollOptions {
  direction?: BrowserPageScrollDirection
  amount?: number
  x?: number
  y?: number
}

export interface BrowserPageScrollResult {
  url: string
  scrollX: number
  scrollY: number
  maxScrollX: number
  maxScrollY: number
  viewportWidth: number
  viewportHeight: number
  capturedAt: number
}

export interface BrowserElementQueryOptions {
  selector: string
  attributes?: string[]
  includeHtml?: boolean
  limit?: number
  maxTextChars?: number
  maxHtmlChars?: number
}

export interface BrowserQueriedElement {
  index: number
  tagName: string
  text: string
  textTruncated: boolean
  html?: string
  htmlTruncated?: boolean
  attributes: Record<string, string>
  href: string | null
  value: string | null
  checked: boolean | null
  visible: boolean
  target: BrowserElementTargetHint | null
}

export interface BrowserElementQueryResult {
  url: string
  selector: string
  selectorError: string | null
  count: number
  limit: number
  elements: BrowserQueriedElement[]
  capturedAt: number
}

export type BrowserPageDiagnosticLevel = 'debug' | 'info' | 'warning' | 'error'
export type BrowserPageDiagnosticKind = 'console' | 'load-error' | 'render-process-gone'

export interface BrowserPageDiagnosticEntry {
  kind: BrowserPageDiagnosticKind
  level: BrowserPageDiagnosticLevel
  message: string
  url: string | null
  line: number | null
  column: number | null
  code: number | null
  capturedAt: number
}

export interface BrowserPageDiagnosticsOptions {
  limit?: number
  clear?: boolean
}

export interface BrowserPageDiagnostics {
  url: string
  title: string | null
  entries: BrowserPageDiagnosticEntry[]
  capturedAt: number
}

export interface BrowserTypeTextOptions {
  text: string
}

export interface BrowserTypeTextResult {
  url: string
  textLength: number
  capturedAt: number
}

export type BrowserKeyModifier = 'shift' | 'control' | 'alt' | 'meta'

export interface BrowserPressKeyOptions {
  key: string
  modifiers?: BrowserKeyModifier[]
  repeat?: number
  waitForNavigation?: boolean
}

export interface BrowserPressKeyResult {
  url: string
  key: string
  repeat: number
  capturedAt: number
}

export type BrowserMouseButton = 'left' | 'middle' | 'right'

export interface BrowserMoveMouseOptions {
  x: number
  y: number
}

export interface BrowserMoveMouseResult {
  url: string
  x: number
  y: number
  capturedAt: number
}

export interface BrowserClickCoordinatesOptions {
  x: number
  y: number
  button?: BrowserMouseButton
  clickCount?: number
  waitForNavigation?: boolean
}

export interface BrowserClickCoordinatesResult {
  url: string
  x: number
  y: number
  button: BrowserMouseButton
  clickCount: number
  capturedAt: number
}

export interface BrowserWaitForSelectorOptions {
  selector: string
  visible?: boolean
  timeoutMs?: number
}

export interface BrowserWaitForSelectorResult {
  url: string
  selector: string
  matched: boolean
  visible: boolean
  count: number
  elapsedMs: number
  target: BrowserElementTargetHint | null
  capturedAt: number
}

export interface BrowserViewportOptions {
  width: number
  height: number
}

export interface BrowserViewportResult {
  url: string
  width: number
  height: number
  capturedAt: number
}

export interface BrowserPageStorageOptions {
  includeLocalStorage?: boolean
  includeSessionStorage?: boolean
  includeCookies?: boolean
  limit?: number
  maxValueChars?: number
}

export interface BrowserStorageEntry {
  name: string
  value: string
  valueTruncated: boolean
}

export interface BrowserPageStorageResult {
  url: string
  localStorage?: BrowserStorageEntry[]
  sessionStorage?: BrowserStorageEntry[]
  cookies?: BrowserStorageEntry[]
  capturedAt: number
}

export type BrowserEvaluateScriptMode = 'expression' | 'function-body'

export interface BrowserEvaluateScriptOptions {
  script: string
  mode?: BrowserEvaluateScriptMode
  timeoutMs?: number
  maxResultChars?: number
}

export interface BrowserEvaluateScriptResult {
  url: string
  ok: boolean
  mode: BrowserEvaluateScriptMode
  result: unknown
  resultText: string
  resultTruncated: boolean
  error: {
    name: string
    message: string
    stack: string | null
  } | null
  durationMs: number
  capturedAt: number
}

export interface BrowserPageWindowState {
  active: boolean
  visible: boolean
  url: string | null
  title: string | null
  canGoBack: boolean
  canGoForward: boolean
}

export type SystemCapabilityId =
  | 'workspace-roots'
  | 'open-path'
  | 'reveal-path'
  | 'open-application'
  | 'run-command'
  | 'shell-env-refresh'

export interface WorkspaceRootEntry {
  path: string
  active: boolean
  exists: boolean
  removable: boolean
  source: 'user' | 'session'
}

export interface SystemIntegrationDescriptor {
  id: string
  label: string
  description: string
  capabilities: SystemCapabilityId[]
}

export interface SystemOverview {
  providers: SystemIntegrationDescriptor[]
  workspaceRoots: WorkspaceRootEntry[]
  activeWorkspaceRoot: string | null
  browserSiteContext: BrowserSiteContext | null
}

export interface SystemDefaultEditorOption {
  id: SystemDefaultEditorId
  label: string
  available: boolean
  applicationPath: string | null
  commandPath: string | null
  iconDataUrl: string | null
}

export interface SystemBrowserSiteChangedEvent {
  sessionId: string
  overview: SystemOverview
  navigationHistory?: BrowserNavigationHistoryRestore | null
}

export interface SystemWindowScreenshotResult {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface SystemRelaunchAppRequest {
  reason?: string | null
}

export interface SystemSessionRequest {
  sessionId: string
}

export interface SystemBrowserWorkspaceArtifactsRequest extends SystemSessionRequest {
  kind?: BrowserWorkspaceArtifactKind
  limit?: number
}

export interface SystemBrowserRecipeSkeletonPreviewRequest extends SystemSessionRequest {
  path: string
}

export interface SystemBrowserPagePresentationRequest extends SystemSessionRequest {
  webContentsId: number
  navigationHistory?: BrowserNavigationHistoryRestore
}

export interface SystemBrowserPageNavigationRequest
  extends SystemSessionRequest, BrowserPageNavigationOptions {}

export interface SystemBrowserSiteRequest extends SystemSessionRequest {
  url: string
}

export interface SystemBrowserScreenshotRequest
  extends SystemSessionRequest, BrowserCaptureScreenshotOptions {}

export interface SystemWorkspaceRootMutationRequest extends SystemSessionRequest {
  path: string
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
  extends SystemSessionRequest, WorkspaceGitDiffOptions {}

export interface SystemWorkspaceGitSwitchBranchRequest extends SystemSessionRequest {
  branch: string
  create?: boolean
  locale?: AppLocale
}

export interface SystemWorkspaceGitCreateBranchRequest extends SystemSessionRequest {
  branch: string
}

export interface SystemWorkspaceGitLogRequest
  extends SystemSessionRequest, WorkspaceGitLogOptions {}

export interface SystemWorkspaceGitFileActionRequest extends SystemSessionRequest {
  action: WorkspaceGitFileAction
  path: string
}

export interface SystemWorkspaceGitActionRequest extends SystemSessionRequest {
  action: WorkspaceGitRemoteAction
}

/** 在指定绝对路径（如自迭代 worktree）下读取 Git 摘要。 */
export interface SystemWorkspaceGitSummaryAtPathRequest extends SystemSessionRequest {
  rootPath: string
}

export interface SystemWorkspaceGitSummary {
  rootPath: string | null
  repository: boolean
  checkedAt: number
  status: WorkspaceGitStatusResult | null
  branches: WorkspaceGitBranch[]
  lineStats: WorkspaceGitLineStats
}

/** 当前会话内所有已注册 user root 的 Git 摘要列表。 */
export interface SystemWorkspaceGitSummariesResult {
  summaries: SystemWorkspaceGitSummary[]
  /** 当前活跃 user root 的摘要，从 summaries 中派生，不存在则为 null。 */
  activeSummary: SystemWorkspaceGitSummary | null
}

export interface SystemWorkspaceGitCommitResult {
  rootPath: string
  commit: WorkspaceGitCommitResult
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitCommitMessageResult {
  rootPath: string
  message: string | null
}

export interface SystemWorkspaceGitDiffResult extends WorkspaceGitDiffResult {
  rootPath: string
}

export interface SystemWorkspaceGitSwitchBranchResult {
  rootPath: string
  previousBranch: string | null
  branch: string
  autoCommit: WorkspaceGitCommitResult | null
  restoredAutoCommit: WorkspaceGitRestoreResult | null
  summary: SystemWorkspaceGitSummary
}

export interface SystemWorkspaceGitCreateBranchResult {
  rootPath: string
  currentBranch: string | null
  branch: string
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

export interface SystemOpenPathOptions {
  editor?: SystemDefaultEditorId
}

export interface SystemFileChangeRequest extends SystemSessionRequest {
  changeId: string
}

export interface SystemOpenPathResult {
  path: string
  opened: boolean
  editor?: SystemDefaultEditorId
  application?: string | null
}

export interface SystemRevealPathResult {
  path: string
  revealed: boolean
}

export interface SystemFileChangePreviewResult {
  changeId: string
  rootPath?: string
  path: string
  created: boolean
  rolledBack: boolean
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

export interface SystemOpenApplicationOptions {
  args?: string[]
  targetPath?: string
}

export interface SystemOpenApplicationResult {
  application: string
  args: string[]
  targetPath?: string
  opened: boolean
}

export interface SystemRunCommandOptions {
  cwd?: string
  timeoutMs?: number
  background?: boolean
  maxOutputChars?: number
}

export type SystemCommandResult = WorkspaceCommandResult
export type SystemCommandScope = 'system' | 'workspace'
export type SystemCommandRunStatus = 'running' | 'passed' | 'failed' | 'timed-out'
export type SystemBackgroundTaskStatus = 'running' | 'exited' | 'unknown'
export type SystemOpenPortProtocol = 'tcp'
export type SystemMetricLevel = 'normal' | 'warn' | 'high' | 'unknown'
export type SystemRecentLogSource = 'background-task' | 'command-run' | 'application'
export type SystemRecentLogLevel = 'info' | 'warn' | 'error' | 'unknown'

export interface SystemProcessInfo {
  pid: number
  ppid: number
  name: string
  command: string
  cwd: string | null
  startTime: string | null
  user: string
  cpuPercent: number
  memoryBytes: number
  status: string
}

export interface SystemProcessQueryOptions {
  limit?: number
  pid?: number
  pids?: number[]
  name?: string
  commandContains?: string
  user?: string
  onlyCurrentUser?: boolean
  minCpuPercent?: number
  minMemoryBytes?: number
  includeCwd?: boolean
}

export interface SystemOpenPortInfo {
  port: number
  protocol: SystemOpenPortProtocol
  pid: number | null
  processName: string | null
  command: string | null
  address: string
  state: string | null
  cwd: string | null
}

export interface SystemOpenPortQueryOptions {
  limit?: number
  pid?: number
  processName?: string
  port?: number
  ports?: number[]
  rangeStart?: number
  rangeEnd?: number
  includeCwd?: boolean
}

export interface SystemMetricsSnapshot {
  sampledAt: number
  cpuUsagePercent: number | null
  cpuCoreCount: number
  memoryUsedBytes: number
  memoryTotalBytes: number
  memoryUsagePercent: number
  swapUsedBytes: number | null
  swapTotalBytes: number | null
  swapUsagePercent: number | null
  diskUsedBytes: number | null
  diskTotalBytes: number | null
  diskUsagePercent: number | null
  loadAverage: {
    oneMinute: number
    fiveMinutes: number
    fifteenMinutes: number
  }
  levels: {
    cpu: SystemMetricLevel
    memory: SystemMetricLevel
    swap: SystemMetricLevel
    disk: SystemMetricLevel
    load: SystemMetricLevel
  }
  topProcesses: SystemProcessInfo[]
}

export interface SystemProjectDiscoveryOptions {
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}

export interface SystemProjectRescanResult {
  refreshedAt: number
  projectCount: number
  roots: string[]
  maxDepth: number
}

export interface SystemDiscoveredProject {
  path: string
  name: string
  /** Framework/language hints, e.g. ['react', 'typescript'] */
  projectKinds: string[]
  /** @deprecated Always empty now — use projectKinds + framework from WorkspaceProjectInfo */
  markers: never[]
  packageManager: string | null
  packageName?: string
  /** Available script names from package.json */
  scripts: string[]
  hasGit: boolean
  repoRoot: string | null
  lastModifiedAt: number | null
  confidence: number
}

export interface SystemRecentProjectEntry extends SystemDiscoveredProject {
  score: number
  lastActiveAt: number | null
  evidence: string[]
  runningTaskCount: number
  hasUncommittedChanges: boolean
  gitBranch: string | null
}

export interface SystemActiveProjectInference {
  project: SystemRecentProjectEntry | null
  confidence: number
  evidence: string[]
  alternatives: SystemRecentProjectEntry[]
}

export interface SystemProjectContextOptions {
  path?: string
}

export interface SystemProjectContextSummary {
  project: SystemDiscoveredProject
  gitStatus: WorkspaceGitStatusResult | null
  changedFiles: WorkspaceGitFileStatusEntry[]
  runningTasks: SystemBackgroundTaskRecord[]
  openPorts: SystemOpenPortInfo[]
  recentCommandRuns: SystemCommandRunRecord[]
  recentFailedCommandRuns: SystemCommandRunRecord[]
  suggestedNextStep: string | null
}

export interface SystemRecentLogQueryOptions {
  limit?: number
  sources?: SystemRecentLogSource[]
  projectPath?: string
  taskId?: string
  runId?: string
  onlyErrors?: boolean
}

export interface SystemRecentLogEntry {
  id: string
  source: SystemRecentLogSource
  level: SystemRecentLogLevel
  occurredAt: number
  summary: string
  excerpt: string
  cwd: string | null
  projectPath: string | null
  pid: number | null
  taskId: string | null
  runId: string | null
  logPath: string | null
}

export interface SystemProcessProjectAssociationOptions extends SystemProjectDiscoveryOptions {
  pid?: number
  name?: string
  commandContains?: string
  onlyCurrentUser?: boolean
  includeUnmatched?: boolean
}

export interface SystemProcessProjectAssociation {
  process: SystemProcessInfo
  project: SystemDiscoveredProject | null
  confidence: number
  evidence: string[]
  ports: SystemOpenPortInfo[]
}

export interface SystemDevEnvironmentSummaryOptions extends SystemProjectDiscoveryOptions {
  logLimit?: number
  processLimit?: number
  portLimit?: number
}

export interface SystemDevEnvironmentSummary {
  generatedAt: number
  headline: string
  activeProject: SystemActiveProjectInference
  projectContext: SystemProjectContextSummary | null
  systemMetrics: SystemMetricsSnapshot
  relatedProcesses: SystemProcessProjectAssociation[]
  runningTasks: SystemBackgroundTaskRecord[]
  openPorts: SystemOpenPortInfo[]
  recentLogs: SystemRecentLogEntry[]
  risks: string[]
  suggestedNextStep: string | null
}

export interface SystemDevRuntimeDiagnosisOptions extends SystemProjectDiscoveryOptions {
  path?: string
  port?: number
  pid?: number
}

export interface SystemDevRuntimeDiagnosis {
  diagnosedAt: number
  target: {
    projectPath: string | null
    pid: number | null
    port: number | null
  }
  activeProject: SystemActiveProjectInference
  projectContext: SystemProjectContextSummary | null
  relatedProcesses: SystemProcessProjectAssociation[]
  runningTasks: SystemBackgroundTaskRecord[]
  openPorts: SystemOpenPortInfo[]
  recentLogs: SystemRecentLogEntry[]
  systemMetrics: SystemMetricsSnapshot
  risks: string[]
  suggestedNextStep: string | null
}

export interface SystemCommandRunRecord {
  id: string
  scope: SystemCommandScope
  command: string
  cwd: string
  startedAt: number
  finishedAt: number | null
  durationMs: number | null
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  success: boolean
  background: boolean
  pid: number | null
  logPath: string | null
  stdoutPreview: string
  stderrPreview: string
  truncated: boolean
  status: SystemCommandRunStatus
  verification: WorkspaceVerificationSummary
}

export interface SystemCommandRunQueryOptions {
  limit?: number
  scope?: SystemCommandScope
  onlyFailed?: boolean
  background?: boolean
}

export interface SystemBackgroundTaskRecord {
  id: string
  runId: string
  scope: SystemCommandScope
  command: string
  cwd: string
  pid: number
  logPath: string | null
  ports: number[]
  reason: string | null
  terminateCommand: string | null
  forceTerminateCommand: string | null
  fallbackTerminateCommand: string | null
  requested: boolean
  autoStarted: boolean
  startedAt: number
  updatedAt: number
  status: SystemBackgroundTaskStatus
  recentOutput: string | null
}

export interface SystemBackgroundTaskQueryOptions {
  limit?: number
  onlyRunning?: boolean
}

export interface SystemShellEnvironmentRefreshResult {
  shell: string
  variableCount: number
  refreshedAt: number
}

export interface SystemEnvironmentCommandAvailability {
  name: string
  available: boolean
  path: string | null
}

export interface SystemEnvironmentInspection {
  os: {
    platform: NodeJS.Platform
    arch: string
    release: string
    homeDir: string
  }
  shell: {
    path: string
    variableCount: number
    pathEntries: string[]
  }
  workspace: {
    sessionRoot: string | null
    activeRoot: string | null
    configuredRoots: WorkspaceRootEntry[]
    activeConfiguredRoot: string | null
  }
  commands: SystemEnvironmentCommandAvailability[]
}

export type SystemGlobalSearchMode = 'paths' | 'content'
export type SystemGlobalSearchPathMatchMode = WorkspacePathMatchMode

export interface SystemGlobalSearchOptions {
  query: string
  mode?: SystemGlobalSearchMode
  rootPath?: string
  limit?: number
  maxDepth?: number
  entryTypes?: Array<WorkspaceFileEntry['type']>
  pathMatchMode?: SystemGlobalSearchPathMatchMode
  extensions?: string[]
  caseSensitive?: boolean
  regex?: boolean
  maxResultsPerFile?: number
  includeHidden?: boolean
  unrestricted?: boolean
}

export interface SystemGlobalSearchResult {
  mode: SystemGlobalSearchMode
  rootPath: string
  count: number
  truncated: boolean
  entries?: WorkspaceFileEntry[]
  matches?: WorkspaceSearchMatch[]
}
