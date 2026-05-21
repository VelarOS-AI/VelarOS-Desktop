import type { ChatPromptFeatureId, StreamTurnContextPayload } from './agent'
import type { ChatProviderId } from './system'
import type { ThinkingDepth } from './team'
import type { ToolCapabilitySchema, ToolCategoryId, ToolPermission } from './tool'

export type SelfIterationRunStatus =
  | 'running'
  | 'awaiting-confirmation'
  | 'paused'
  | 'aborted'
  | 'completed'
  | 'failed'

export type SelfIterationRunPhase =
  | 'discover'
  | 'plan'
  | 'mutate'
  | 'verify'
  | 'repair'
  | 'review'
  | 'paused'

export type SelfIterationEventKind =
  | 'created'
  | 'user-command'
  | 'chat-dispatched'
  | 'trace'
  | 'status'
  | 'verification'
  | 'resume'
  | 'abort'
  | 'note'
  | 'error'

export interface SelfIterationRunRecord {
  id: string
  sessionId: string
  workspaceRoot: string
  objective: string
  status: SelfIterationRunStatus
  phase: SelfIterationRunPhase
  currentStep: string
  continuationBrief: string
  createdAt: number
  updatedAt: number
  completedAt: Nullable<number>
}

export interface SelfIterationEventRecord {
  id: string
  runId: string
  kind: SelfIterationEventKind
  title: string
  summary: Nullable<string>
  payload: Record<string, unknown>
  createdAt: number
}

export interface SelfIterationSnapshot {
  activeRun: Nullable<SelfIterationRunRecord>
  recentRuns: SelfIterationRunRecord[]
  events: SelfIterationEventRecord[]
  resumeBrief: Nullable<string>
}

export interface SelfIterationLedgerChangedEvent {
  schemaVersion: 1
  kind: 'velaros.selfIterationLedgerChanged'
  generatedAt: string
  workspaceRoot: string
  sessionId: string
  runId: string
  changeKind: 'run-created' | 'run-updated' | 'event-appended'
  run: SelfIterationRunRecord
  event: Nullable<SelfIterationEventRecord>
}

export type SelfIterationTargetStatus =
  | 'idle'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'exited'
  | 'failed'

export interface SelfIterationTargetProcessState {
  status: SelfIterationTargetStatus
  command: Nullable<string>
  cwd: Nullable<string>
  workspace: Nullable<SelfIterationTargetWorkspace>
  pid: Nullable<number>
  remoteDebuggingPort: Nullable<number>
  startedAt: Nullable<number>
  updatedAt: Nullable<number>
  exitedAt: Nullable<number>
  exitCode: Nullable<number>
  signal: Nullable<string>
  logPath: Nullable<string>
  recentOutput: string
  error: Nullable<string>
}

export interface SelfIterationTargetChangedEvent {
  schemaVersion: 1
  kind: 'velaros.selfIterationTargetChanged'
  generatedAt: string
  workspaceRoot: Nullable<string>
  status: SelfIterationTargetStatus
  target: SelfIterationTargetProcessState
}

export type SelfIterationTargetWorkspaceMode = 'source' | 'worktree'

export interface SelfIterationTargetWorkspace {
  mode: SelfIterationTargetWorkspaceMode
  sourceRoot: string
  targetRoot: string
  /** 当前 run 使用的隔离分支名（per-run branch）。 */
  branchName: Nullable<string>
  /**
   * worktree 的 session 主分支名（同一 session 共用）。
   * promote 时 run 分支先合并到此分支，再由此快进到源工作区。
   */
  sessionBranchName: Nullable<string>
  baseBranch: Nullable<string>
  baseCommit: Nullable<string>
  dirtySource: boolean
  reused: boolean
  createdAt: number
}

export type SelfIterationTargetHealth =
  | 'idle'
  | 'starting'
  | 'healthy'
  | 'stopping'
  | 'exited'
  | 'failed'

export type SelfIterationTargetWatchdogStatus =
  | 'ok'
  | 'warning'
  | 'stale'
  | 'unavailable'

export interface SelfIterationTargetWatchdogReport {
  status: SelfIterationTargetWatchdogStatus
  headline: string
  issues: string[]
  processAgeMs: Nullable<number>
  idleMs: Nullable<number>
  canRestart: boolean
  generatedAt: number
}

export interface SelfIterationTargetDiagnostic {
  generatedAt: number
  health: SelfIterationTargetHealth
  watchdog: SelfIterationTargetWatchdogReport
  headline: string
  target: SelfIterationTargetProcessState
  risks: string[]
  suggestedNextStep: string
  resumePrompt: string
}

export interface SelfIterationTargetPageSummary {
  id: string
  type: string
  title: string
  url: string
  webSocketDebuggerUrl: Nullable<string>
}

export interface SelfIterationTargetDomBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface SelfIterationTargetDomOutlineEntry {
  depth: number
  tag: string
  role: Nullable<string>
  label: Nullable<string>
  id: Nullable<string>
  className: Nullable<string>
  clickable: boolean
  visible: boolean
  bounds: Nullable<SelfIterationTargetDomBounds>
}

export interface SelfIterationTargetConsoleEntry {
  id: string
  level: 'debug' | 'info' | 'log' | 'warn' | 'error' | 'exception'
  message: string
  timestamp: number
}

export interface SelfIterationTargetRuntimeError {
  message: string
  timestamp: number
}

export interface SelfIterationTargetScreenshot {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface SelfIterationTargetRuntimeSnapshot {
  generatedAt: number
  target: SelfIterationTargetProcessState
  debugPort: Nullable<number>
  pages: SelfIterationTargetPageSummary[]
  selectedPageId: Nullable<string>
  title: Nullable<string>
  url: Nullable<string>
  readyState: Nullable<string>
  viewport: Nullable<SelfIterationTargetDomBounds>
  screenshot: Nullable<SelfIterationTargetScreenshot>
  domOutline: SelfIterationTargetDomOutlineEntry[]
  consoleEntries: SelfIterationTargetConsoleEntry[]
  runtimeErrors: SelfIterationTargetRuntimeError[]
  error: Nullable<string>
}

export interface SelfIterationTargetChatStatus {
  available: boolean
  version: Nullable<number>
  sessionId: Nullable<string>
  sessionKind: Nullable<string>
  runtimeStatus: string
  isStreaming: boolean
  messageCount: number
  lastUserText: Nullable<string>
  lastAssistantText: Nullable<string>
  lastTraceSummary: Nullable<string>
  updatedAt: number
}

export interface SelfIterationTargetChatResult {
  generatedAt: number
  target: SelfIterationTargetProcessState
  debugPort: Nullable<number>
  pageId: Nullable<string>
  sent: boolean
  status: Nullable<SelfIterationTargetChatStatus>
  error: Nullable<string>
}

export interface SelfIterationPromotionResult {
  sourceRoot: string
  targetRoot: string
  branchName: string
  sourceBranch: Nullable<string>
  commitSha: Nullable<string>
  changedFiles: string[]
  mergeOutput: string
  promotedAt: number
}

export interface SelfIterationCreateRunRequest {
  sessionId: string
  workspaceRoot: string
  objective: string
}

export type SelfIterationSnapshotScope = 'session' | 'workspace'

export interface SelfIterationSnapshotRequest {
  sessionId: string
  workspaceRoot: string
  runId?: string
  eventLimit?: number
  runLimit?: number
  scope?: SelfIterationSnapshotScope
}

export interface SelfIterationRunEventTailRequest extends SelfIterationSnapshotRequest {
  afterEventCreatedAt?: number
}

export interface SelfIterationRunEventTail {
  schemaVersion: 1
  kind: 'velaros.selfIterationRunEventTail'
  generatedAt: string
  request: SelfIterationRunEventTailRequest
  activeRun: Nullable<SelfIterationRunRecord>
  recentRuns: SelfIterationRunRecord[]
  events: SelfIterationEventRecord[]
  eventCount: number
  latestEventCreatedAt: Nullable<number>
  resumeBrief: Nullable<string>
  nextPollRequest: SelfIterationRunEventTailRequest
}

export interface SelfIterationAbortRunRequest {
  runId: string
  workspaceRoot: string
  reason?: LooseOptional<string>
  requestedBy?: LooseOptional<string>
  stopTarget?: boolean
  forceTarget?: boolean
}

export interface SelfIterationAbortRunTargetResult {
  requested: boolean
  attempted: boolean
  stopped: boolean
  before: Nullable<SelfIterationTargetProcessState>
  after: Nullable<SelfIterationTargetProcessState>
  skippedReason: Nullable<string>
  error: Nullable<string>
}

export interface SelfIterationAbortRunResult {
  schemaVersion: 1
  kind: 'velaros.selfIterationRunAbortResult'
  generatedAt: string
  aborted: boolean
  run: SelfIterationRunRecord
  event: Nullable<SelfIterationEventRecord>
  targetStop: SelfIterationAbortRunTargetResult
  nextActions: string[]
}

export type SelfIterationSupervisorControlAction =
  | 'abort-run'
  | 'append-message'
  | 'inspect-runtime-context'
  | 'probe-tool'
  | 'provide-approval'
  | 'record-supervisor-turn'
  | 'record-supervisor-evaluation'
  | 'request-promotion'
  | 'run-quality'
  | 'set-execution-profile'
  | 'set-permission-profile'
  | 'set-plugin-profile'
  | 'takeover-turn'

export type SelfIterationSupervisorApprovalDecision = 'approved' | 'denied'

export type SelfIterationSupervisorApprovalRiskLevel = 'low' | 'high'

export type SelfIterationSupervisorQualityStatus = 'passed' | 'failed' | 'skipped' | 'unknown'

export type SelfIterationSupervisorPromotionDecision = 'promote' | 'handoff' | 'reject'

export interface SelfIterationSupervisorEventStreamRequest {
  taskId: string
  workspaceRoot: string
  sessionId?: string
  runId?: string
  afterEventCreatedAt?: number
  eventLimit?: number
  runLimit?: number
}

export interface SelfIterationSupervisorEventSummary {
  eventId: Nullable<string>
  runId: Nullable<string>
  action: SelfIterationSupervisorControlAction
  title: string
  summary: Nullable<string>
  requestedBy: Nullable<string>
  delivery: Nullable<string>
  createdAt: Nullable<number>
  payload: Record<string, unknown>
}

export interface SelfIterationSupervisorEventStream {
  schemaVersion: 1
  kind: 'velaros.selfIterationSupervisorEventStream'
  generatedAt: string
  taskId: string
  workspaceRoot: string
  runId: Nullable<string>
  sessionId: Nullable<string>
  request: SelfIterationSupervisorEventStreamRequest
  eventTail: SelfIterationRunEventTail
  controls: SelfIterationSupervisorEventSummary[]
  controlCount: number
  latestEventCreatedAt: Nullable<number>
  nextPollRequest: SelfIterationSupervisorEventStreamRequest
}

export interface SelfIterationSupervisorAppendMessageRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  message: string
  requestedBy?: LooseOptional<string>
  target?: LooseOptional<'internal-ai-debug-session' | 'supervisor-note'>
}

export interface SelfIterationSupervisorProbeToolRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  sessionId?: string
  requestedBy?: LooseOptional<string>
  toolName: string
  args?: Record<string, unknown>
  orchestratorPhase?: SelfIterationRuntimeOrchestratorPhase
  executionProfile?: SelfIterationTaskExecutionProfile
  pluginProfile?: SelfIterationTaskPluginProfile
  permissionProfile?: SelfIterationTaskPermissionProfile
  allowHighRisk?: boolean
  recordEvent?: boolean
}

export type SelfIterationToolProbeStatus = 'passed' | 'failed' | 'blocked'

export type SelfIterationRuntimeContextSource = 'latest-execution' | 'synthetic-probe'

export type SelfIterationRuntimeOrchestratorPhase =
  | 'Discovery'
  | 'Replay'
  | 'Mutate'
  | 'Verify'
  | 'Synthesis'

export interface SelfIterationRuntimeContextMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: unknown
}

export interface SelfIterationSupervisorRuntimeContextRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  sessionId?: string
  requestedBy?: LooseOptional<string>
  message?: LooseOptional<string>
  messages?: SelfIterationRuntimeContextMessage[]
  executionProfile?: SelfIterationTaskExecutionProfile
  pluginProfile?: SelfIterationTaskPluginProfile
  permissionProfile?: SelfIterationTaskPermissionProfile
  orchestratorPhase?: SelfIterationRuntimeOrchestratorPhase
  includeSystemPrompt?: boolean
  includeToolSchemas?: boolean
  preferLiveContext?: boolean
  recordEvent?: boolean
}

export type SelfIterationSupervisorTakeoverIntent =
  | 'inspect'
  | 'act'
  | 'verify'
  | 'repair'
  | 'promote'
  | 'handoff'

export interface SelfIterationSupervisorTakeoverTurnRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  sessionId?: string
  requestedBy?: LooseOptional<string>
  instruction: string
  intent?: SelfIterationSupervisorTakeoverIntent
  observations?: string[]
  completedActions?: string[]
  messages?: SelfIterationRuntimeContextMessage[]
  executionProfile?: SelfIterationTaskExecutionProfile
  pluginProfile?: SelfIterationTaskPluginProfile
  permissionProfile?: SelfIterationTaskPermissionProfile
  orchestratorPhase?: SelfIterationRuntimeOrchestratorPhase
  includeSystemPrompt?: boolean
  includeToolSchemas?: boolean
  preferLiveContext?: boolean
  recordEvent?: boolean
}

export interface SelfIterationSupervisorTakeoverActionRoute {
  action: SelfIterationSupervisorControlAction
  method: 'GET' | 'POST'
  path: string
  description: string
  requiredFields: string[]
}

export interface SelfIterationSupervisorTakeoverTurnResult {
  schemaVersion: 1
  kind: 'velaros.selfIterationSupervisorTakeoverTurn'
  generatedAt: string
  taskId: string
  workspaceRoot: string
  runId: Nullable<string>
  sessionId: string
  requestedBy: Nullable<string>
  instruction: string
  intent: SelfIterationSupervisorTakeoverIntent
  observations: string[]
  completedActions: string[]
  runtimeContext: SelfIterationRuntimeContextProbeResult
  actionRoutes: SelfIterationSupervisorTakeoverActionRoute[]
  takeoverProtocol: string[]
  event: Nullable<SelfIterationEventRecord>
  nextActions: string[]
}

export interface SelfIterationRuntimeContextTool {
  name: string
  description: string
  categoryId: Nullable<ToolCategoryId>
  permissions: ToolPermission[]
  capabilities: Nullable<ToolCapabilitySchema>
  inputSchema: Nullable<Record<string, unknown>>
}

export interface SelfIterationRuntimeContextProbeResult {
  schemaVersion: 1
  kind: 'velaros.selfIterationRuntimeContextProbe'
  generatedAt: string
  taskId: string
  workspaceRoot: string
  runId: Nullable<string>
  sessionId: string
  requestedBy: Nullable<string>
  source: SelfIterationRuntimeContextSource
  executionId: Nullable<string>
  agentMode: SelfIterationTaskAgentMode
  orchestratorMode: SelfIterationTaskOrchestratorMode
  orchestratorPhase: Nullable<SelfIterationRuntimeOrchestratorPhase>
  promptFeatures: ChatPromptFeatureId[]
  enabledToolCategories: ToolCategoryId[]
  allowedTools: string[]
  toolCount: number
  tools: SelfIterationRuntimeContextTool[]
  model: Nullable<StreamTurnContextPayload['roleRuntimeModel']>
  turnContext: Nullable<StreamTurnContextPayload>
  systemPrompt: Nullable<string>
  systemPromptPreview: Nullable<string>
  messages: StreamTurnContextPayload['messages']
  promptSegmentCount: number
  skippedPromptSegmentCount: number
  devEnvironmentContext: Nullable<string>
  event: Nullable<SelfIterationEventRecord>
  nextActions: string[]
}

export interface SelfIterationToolProbeResult {
  schemaVersion: 1
  kind: 'velaros.selfIterationToolProbe'
  generatedAt: string
  taskId: string
  workspaceRoot: string
  runId: Nullable<string>
  sessionId: string
  requestedBy: Nullable<string>
  toolName: string
  status: SelfIterationToolProbeStatus
  visible: boolean
  categoryId: Nullable<ToolCategoryId>
  permissions: ToolPermission[]
  promptFeatures: ChatPromptFeatureId[]
  enabledToolCategories: ToolCategoryId[]
  availableToolCount: number
  allowHighRisk: boolean
  startedAt: string
  completedAt: string
  durationMs: number
  output: Nullable<unknown>
  outputPreview: Nullable<string>
  error: Nullable<string>
  event: Nullable<SelfIterationEventRecord>
  nextActions: string[]
}

export interface SelfIterationSupervisorProvideApprovalRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  decision: SelfIterationSupervisorApprovalDecision
  riskLevel: SelfIterationSupervisorApprovalRiskLevel
  approvalId?: LooseOptional<string>
  target?: LooseOptional<string>
  reason?: LooseOptional<string>
}

export interface SelfIterationSupervisorRunQualityRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  qualityRunId: string
  status: SelfIterationSupervisorQualityStatus
  suiteIds?: string[]
  qualityPolicy?: SelfIterationTaskQualityPolicy
  command?: LooseOptional<string>
  artifacts?: Record<string, unknown>
  result?: Record<string, unknown>
}

export interface SelfIterationSupervisorRecordTurnRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  observed: string
  decision: string
  actionSummary?: LooseOptional<string>
  reasonSummary?: LooseOptional<string>
  result?: LooseOptional<string>
  nextWatch?: LooseOptional<string>
}

export interface SelfIterationSupervisorRecordEvaluationRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  summary?: LooseOptional<string>
  evaluation: Record<string, unknown>
  loop?: Record<string, unknown>
}

export interface SelfIterationSupervisorRequestPromotionRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  decision: SelfIterationSupervisorPromotionDecision
  reason?: LooseOptional<string>
  commitMessage?: LooseOptional<string>
}

export interface SelfIterationSupervisorSetExecutionProfileRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  profile: SelfIterationTaskExecutionProfile
}

export interface SelfIterationSupervisorSetPermissionProfileRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  profile: SelfIterationTaskPermissionProfile
}

export interface SelfIterationSupervisorSetPluginProfileRequest {
  taskId: string
  workspaceRoot: string
  runId?: string
  requestedBy?: LooseOptional<string>
  profile: SelfIterationTaskPluginProfile
}

export interface SelfIterationSupervisorControlResult {
  schemaVersion: 1
  kind: 'velaros.selfIterationSupervisorControlResult'
  generatedAt: string
  action: SelfIterationSupervisorControlAction
  taskId: string
  runId: string
  status: 'recorded' | 'blocked'
  delivery: 'ledger-only' | 'external-executed' | 'runtime-applied'
  event: Nullable<SelfIterationEventRecord>
  nextActions: string[]
}

export interface SelfIterationAppendEventRequest {
  runId: string
  kind: SelfIterationEventKind
  title: string
  summary?: LooseOptional<string>
  payload?: Record<string, unknown>
}

export interface SelfIterationUpdateRunRequest {
  runId: string
  status?: SelfIterationRunStatus
  phase?: SelfIterationRunPhase
  currentStep?: string
  continuationBrief?: string
}

export interface SelfIterationTargetRequest {
  workspaceRoot: string
  /**
   * 发起请求的 chat session（Dev Console 当前会话）。
   * 用于把分身运行目标进程状态限定在所属会话，避免跨会话误显示或误操作。
   */
  chatSessionId?: LooseOptional<string>
}

export interface SelfIterationTargetInspectRequest extends SelfIterationTargetRequest {
  pageId?: string
  includeScreenshot?: boolean
  includeDom?: boolean
  includeConsole?: boolean
}

export interface SelfIterationTargetChatRequest extends SelfIterationTargetRequest {
  pageId?: string
  message: string
  waitForCompletion?: boolean
  timeoutMs?: number
}

export interface SelfIterationTargetStartRequest extends SelfIterationTargetRequest {
  command?: string
  runId?: string
  objective?: string
  useWorktree?: boolean
}

export interface SelfIterationTargetStopRequest extends SelfIterationTargetRequest {
  force?: boolean
}

export interface SelfIterationPromoteTargetRequest extends SelfIterationTargetRequest {
  runId?: string
  commitMessage?: string
}

export type SelfIterationTaskEvidenceKind =
  | 'diff'
  | 'tests'
  | 'runtime'
  | 'target-chat'
  | 'screenshot'
  | 'docs'
  | 'log'
  | 'quality-report'

export type SelfIterationTaskMode = 'analyze' | 'edit' | 'verify' | 'repair' | 'full-loop'

export type SelfIterationTaskQualityPolicy = 'changed' | 'focused' | 'full'

export type SelfIterationTaskAgentMode = 'solo' | 'team'

export type SelfIterationTaskOrchestratorMode = 'off' | 'on'

export type SelfIterationTaskPermissionApprovalMode = 'low-risk-auto' | 'full-access'

export type SelfIterationTaskSupervisorLoopMode =
  | 'observe-only'
  | 'supervised-auto-repair'
  | 'full-supervisor'

export type SelfIterationTaskSupervisorAppendStrategy =
  | 'none'
  | 'on-blocker'
  | 'on-drift'
  | 'on-quality-failure'

export interface SelfIterationTaskExecutionProfile {
  agentMode: SelfIterationTaskAgentMode
  orchestratorMode?: SelfIterationTaskOrchestratorMode
  providerId?: ChatProviderId
  modelId?: string
  teamProfileId?: string
  thinkingDepth?: ThinkingDepth
  maxSteps?: number
  maxRounds?: number
  timeoutMs?: number
}

export interface SelfIterationTaskPluginProfile {
  enabledPluginIds?: string[]
  disabledPluginIds?: string[]
  pluginConfigRefs?: string[]
  allowInactivePluginSuggestions?: boolean
}

export interface SelfIterationTaskPermissionProfile {
  approvalMode: SelfIterationTaskPermissionApprovalMode
  allowHighRiskTools?: boolean
  allowDestructiveGit?: boolean
  allowOutsideWorkspaceWrite?: boolean
  requireHumanConfirmationFor?: string[]
}

export interface SelfIterationTaskSupervisorProfile {
  loopMode: SelfIterationTaskSupervisorLoopMode
  maxSupervisorTurns?: number
  stopOnFirstFailure?: boolean
  appendStrategy?: SelfIterationTaskSupervisorAppendStrategy
}

export type SelfIterationTaskResultStatus =
  | 'passed'
  | 'failed'
  | 'blocked'
  | 'needs-input'
  | 'promoted'

export interface SelfIterationTaskRequest {
  objective: string
  mode: SelfIterationTaskMode
  workspaceRoot: string
  targetBranch?: string
  maxRounds: number
  qualityPolicy: SelfIterationTaskQualityPolicy
  allowPromotion: boolean
  requiredEvidence?: SelfIterationTaskEvidenceKind[]
  executionProfile?: SelfIterationTaskExecutionProfile
  pluginProfile?: SelfIterationTaskPluginProfile
  permissionProfile?: SelfIterationTaskPermissionProfile
  supervisorProfile?: SelfIterationTaskSupervisorProfile
}

export interface SelfIterationTaskEvidence {
  kind: SelfIterationTaskEvidenceKind
  summary: string
  status?: 'passed' | 'failed' | 'warning' | 'info' | 'blocked'
  path?: string
  url?: string
  suiteId?: string
  createdAt?: string
  metadata?: Record<string, unknown>
}

export interface SelfIterationTaskRunnerReference {
  sessionId: string
  runId: Nullable<string>
  dispatchStatus: SelfIterationTaskRunnerDispatchStatus
  executionStatus: Nullable<SelfIterationTaskRunnerExecutionStatus>
  observeScope: 'workspace'
  taskStatusCommand: string
  appIpcMethod: 'selfIteration.executeSelfIterationTaskRun'
  abortIpcMethod: 'selfIteration.abortSelfIterationRun'
  abortRunRequest: Nullable<SelfIterationAbortRunRequest>
  ledgerSnapshotRequest: {
    sessionId: string
    workspaceRoot: string
    runId: Nullable<string>
    scope: 'workspace'
  }
}

export interface SelfIterationTaskResult {
  taskId: string
  status: SelfIterationTaskResultStatus
  runner: SelfIterationTaskRunnerReference
  changedFiles: string[]
  qualityRunIds: string[]
  evidence: SelfIterationTaskEvidence[]
  evaluation: SelfIterationTaskEvaluation
  failureSummary?: string
  nextActions: string[]
  startedAt?: string
  completedAt?: string
  promotion?: {
    requested?: boolean
    completed?: boolean
    branch?: string
    commit?: string
    requiresHostRestart?: boolean
  }
}

export interface SelfIterationTaskStatusArtifacts {
  inputJson?: string
  taskJson: string
  requestJson: string
  adapterPlanJson: string
  runnerDispatchJson: string
  resultJson: string
  appExecutionJson?: LooseOptional<string>
  runnerExecutionJson?: LooseOptional<string>
  qualityEvidenceJson?: LooseOptional<string>
  evaluationJson?: LooseOptional<string>
  qualityRunJson: Nullable<string>
  qualitySummary: Nullable<string>
  qualityHtml: Nullable<string>
}

export interface SelfIterationTaskStatus {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskStatus'
  generatedAt: string
  taskId: string
  status: SelfIterationTaskResultStatus
  request: SelfIterationTaskRequest
  runner: SelfIterationTaskRunnerReference
  result: SelfIterationTaskResult
  evaluation: SelfIterationTaskEvaluation
  qualityEvidence: Nullable<{
    runId: string
    status: string
    runJsonPath: string
    summaryPath: Nullable<string>
    htmlPath: Nullable<string>
  }>
  artifacts: SelfIterationTaskStatusArtifacts
  nextActions: string[]
}

export type SelfIterationTaskGatewayPlanStatus = 'ready' | 'requires-internal-runner'

export type SelfIterationTaskGatewayPlanStepOwner =
  | 'task-gateway-cli'
  | 'quality-cli'
  | 'main-service'
  | 'agent-runtime'

export type SelfIterationTaskGatewayPlanStepStatus =
  | 'implemented'
  | 'planned'
  | 'not-required'

export interface SelfIterationTaskGatewayPlanStep {
  id: string
  owner: SelfIterationTaskGatewayPlanStepOwner
  status: SelfIterationTaskGatewayPlanStepStatus
  summary: string
  method?: string
  command?: string
  condition?: string
}

export interface SelfIterationTaskGatewayPlan {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskGatewayPlan'
  generatedAt: string
  mode: SelfIterationTaskMode
  qualityPolicy: SelfIterationTaskQualityPolicy
  supported: boolean
  status: SelfIterationTaskGatewayPlanStatus
  supportedModes: SelfIterationTaskMode[]
  plannedRunnerModes: SelfIterationTaskMode[]
  steps: SelfIterationTaskGatewayPlanStep[]
  blockingReasons: string[]
}

export type SelfIterationTaskRunnerDispatchStatus = 'not-required' | 'prepared' | 'blocked'

export interface SelfIterationTaskRunnerDispatch {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskRunnerDispatch'
  generatedAt: string
  taskId: string
  runId: Nullable<string>
  sessionId: string
  status: SelfIterationTaskRunnerDispatchStatus
  developerContext: 'self-iteration-workbench'
  mode: SelfIterationTaskMode
  objective: string
  workspaceRoot: string
  qualityPolicy: SelfIterationTaskQualityPolicy
  qualityCommand: string
  maxRounds: number
  allowPromotion: boolean
  requiredEvidence: SelfIterationTaskEvidenceKind[]
  executionProfile?: SelfIterationTaskExecutionProfile
  pluginProfile?: SelfIterationTaskPluginProfile
  permissionProfile?: SelfIterationTaskPermissionProfile
  supervisorProfile?: SelfIterationTaskSupervisorProfile
  prompt: Nullable<string>
  blockingReasons: string[]
  nextActions: string[]
}

export type SelfIterationTaskRunnerExecutionStatus =
  | 'not-required'
  | 'running'
  | 'completed'
  | 'failed'
  | 'aborted'
  | 'awaiting-input'
  | 'awaiting-confirmation'
  | 'blocked'

export interface SelfIterationTaskRunnerExecution {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskRunnerExecution'
  generatedAt: string
  taskId: string
  runId: Nullable<string>
  sessionId: string
  status: SelfIterationTaskRunnerExecutionStatus
  dispatchStatus: SelfIterationTaskRunnerDispatchStatus
  executionId: Nullable<string>
  startedAt: Nullable<string>
  completedAt: Nullable<string>
  textPreview: Nullable<string>
  eventCounts: Record<string, number>
  error: Nullable<string>
  nextActions: string[]
}

export type SelfIterationTaskQualityEvidenceStatus = 'available' | 'missing' | 'stale'

export interface SelfIterationTaskQualityEvidence {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskQualityEvidence'
  generatedAt: string
  taskId: string
  runId: Nullable<string>
  source: 'latest-quality-run'
  status: SelfIterationTaskQualityEvidenceStatus
  qualityRunId: Nullable<string>
  qualityStatus: Nullable<string>
  qualityCommand: string
  completedAt: Nullable<string>
  isFreshForRunner: boolean
  freshnessReason: string
  runJsonPath: Nullable<string>
  summaryPath: Nullable<string>
  htmlPath: Nullable<string>
  requiredSuites: string[]
  testSummary: Nullable<Record<string, unknown>>
  qualityAssessment: Nullable<Record<string, unknown>>
  nextActions: string[]
  error: Nullable<string>
}

export type SelfIterationTaskEvaluationOutcome = 'passed' | 'needs-repair' | 'blocked'

export type SelfIterationTaskEvaluationCategory =
  | 'none'
  | 'internal-runner-failure'
  | 'quality-evidence-missing'
  | 'quality-evidence-stale'
  | 'test-failure'
  | 'implementation-failure'
  | 'tool-failure'
  | 'permission-blocked'
  | 'runtime-issue'
  | 'documentation-gap'
  | 'prompt-issue'
  | 'unknown'

export interface SelfIterationTaskEvaluation {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskEvaluation'
  generatedAt: string
  taskId: string
  runId: Nullable<string>
  outcome: SelfIterationTaskEvaluationOutcome
  primaryCategory: SelfIterationTaskEvaluationCategory
  confidence: 'low' | 'medium' | 'high'
  summary: string
  signals: string[]
  nextActions: string[]
}

export interface SelfIterationTaskRunPreparation {
  taskId: string
  status: 'ready' | 'blocked'
  run: SelfIterationRunRecord
  plan: SelfIterationTaskGatewayPlan
  dispatch: SelfIterationTaskRunnerDispatch
  nextActions: string[]
}

export interface SelfIterationTaskRunPreparationRequest {
  request: SelfIterationTaskRequest
  taskId?: string
  sessionId?: string
}

export interface SelfIterationTaskExecutionRequest extends SelfIterationTaskRunPreparationRequest {
  timeoutMs?: number
}

export interface SelfIterationTaskExecutionResult {
  preparation: SelfIterationTaskRunPreparation
  runnerExecution: SelfIterationTaskRunnerExecution
  qualityEvidence: SelfIterationTaskQualityEvidence
  evaluation: SelfIterationTaskEvaluation
}
