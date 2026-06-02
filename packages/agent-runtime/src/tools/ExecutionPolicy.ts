import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import {
  getToolSurfaceFallbackChain,
} from '@velaros/core/constants/toolSurfaceProfiles'
import { AppError } from '@velaros/core/error'
import type { ScopedLog } from '@velaros/core/logger'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentRoleId,
  BrowserCaptureScreenshotOptions,
  BrowserControlMode,
  BrowserScreenshotArtifact,
  CapabilityAutoApprovalNotice,
  RunProfileSelectionId,
  ToolAvailabilityScope,
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
  ToolPermission,
  ToolRole,
  ToolSurfaceProfileId,
} from '@velaros/core/types'
import { readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import {
  cloneOrchestratorSnapshot,
  evaluateAndRecordOrchestratorToolPolicy,
  formatOrchestratorDenial,
  mapOrchestratorError,
  type OrchestratorRuntimeSnapshot,
  type ToolEffectDescriptor,
  type ToolOrchestratorApi,
} from '../orchestration'

import { decideToolCategoryAccess } from './access-policy'
import { buildToolSpaceRecoveryGuide, type ToolSpaceRecoveryGuide } from './tool-space-recovery'

const executionPolicyLog = logRuntime.tag('ToolExecutionPolicy')

interface ErrorCauseRecord {
  reason?: unknown
  cause?: unknown
}

interface TransactionIdRecord {
  transactionId?: unknown
}

/**
 * 从 AppError 链里抽出 workspace kernel 抛出的稳定错误 reason（例如
 * BASE_REVISION_MISMATCH）。AppError 会把原始错误包成 cause，这里逐层下钻取 reason。
 */
function extractWorkspaceErrorReason(error: AppError): LooseOptional<string> {
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current && isObject(current) && !seen.has(current)) {
    seen.add(current)
    const record = current as ErrorCauseRecord
    if (isNonBlankString(record.reason)) {
      return record.reason.trim()
    }
    current = record.cause
  }
  return null
}

interface ToolSchemaIssue {
  path: PropertyKey[]
  message: string
  expected?: unknown
  code?: unknown
}

type ToolSchemaResult<TInput> =
  | {
      success: true
      data: TInput
    }
  | {
      success: false
      error: {
        issues: ToolSchemaIssue[]
      }
    }

type ToolSchema<TInput> = {
  safeParse(input: unknown): ToolSchemaResult<TInput>
}

type ToolVisibleSurfaceProfileId = ToolSurfaceProfileId | 'base'

interface ToolExecutionPolicySurface<TSurfaceInput = any, TBaseInput = any> {
  schema: ToolSchema<TSurfaceInput>
  normalize?: (input: TSurfaceInput, context: any) => TBaseInput
}

interface ToolSchemaIssueDetail {
  path: string
  message: string
}

type ToolArgsValidationResult<TInput> =
  | {
      success: true
      data: TInput
      args: Record<string, unknown>
      normalized: boolean
    }
  | {
      success: false
      error: { issues: ToolSchemaIssue[] }
      issues: ToolSchemaIssueDetail[]
    }

interface ToolExecutionPolicyTool<TInput = any> {
  schema: ToolSchema<TInput>
  surfaces?: Partial<Record<ToolSurfaceProfileId, ToolExecutionPolicySurface<any, TInput>>>
  permissions?: readonly ToolPermission[]
  capabilities?: ToolCapabilitySchema
  resolveToolEffect?: LooseOptional<
    (input: TInput, ctx: any) => LooseOptional<ToolEffectDescriptor>
  >
  execute(input: TInput, context: ToolExecutionPolicyContext): Promise<unknown> | unknown
  isConcurrencySafe?: (input: Record<string, unknown>) => boolean
}

interface ToolExecutionPolicyRegistry {
  get(toolName: string): LooseOptional<ToolExecutionPolicyTool<any>>
  listAvailable(
    toolContext: unknown,
    allowList?: string[],
    scope?: ToolAvailabilityScope
  ): Array<{ name: string }>
  getDescriptor(toolName: string): LooseOptional<{ categoryId?: ToolCategoryId; role?: ToolRole }>
}

interface ToolExecutionPolicyCodingSession {
  recordToolResult(toolName: string, output: unknown): void
  recordToolCallResult?: (toolName: string, args: Record<string, unknown>, output: unknown) => void
  recordToolCallFailure: (
    toolName: string,
    args: Record<string, unknown>,
    error: { code?: LooseOptional<string>; reason?: LooseOptional<string> }
  ) => void
  getRedundantToolCallMessage: (
    toolName: string,
    args: Record<string, unknown>
  ) => LooseOptional<string>
  consumePendingAutoApprovalNotice: (
    categoryId: ToolCategoryId
  ) => LooseOptional<CapabilityAutoApprovalNotice>
  hasSessionToolCategoryApproval: (categoryId: ToolCategoryId) => boolean
  grantSessionToolCategoryApproval?: (categoryId: ToolCategoryId) => unknown
  getToolSurfaceProfile: () => ToolSurfaceProfileId
  setToolSurfaceProfile: (profile: ToolSurfaceProfileId, reason?: string) => ToolSurfaceProfileId
  getRunProfile: () => RunProfileSelectionId
  setRunProfile: (profile: RunProfileSelectionId, reason?: string) => RunProfileSelectionId
}

interface ToolExecutionPolicyExecution {
  awaitConfirmationDecision(
    message: string,
    abortSignal: AbortSignal,
    options?: ToolConfirmationDecisionOptions
  ): Promise<{
    approved: boolean
    message?: LooseOptional<string>
  }>
}

interface ToolExecutionPolicyBrowserApi {
  isActive(): boolean
  captureScreenshot(options?: BrowserCaptureScreenshotOptions): Promise<BrowserScreenshotArtifact>
}

interface ToolExecutionPolicyContext {
  abortSignal: AbortSignal
  log: ScopedLog
  codingSession: ToolExecutionPolicyCodingSession
  browser: ToolExecutionPolicyBrowserApi
  browserControlMode: BrowserControlMode
  role: { id: AgentRoleId }
  hasWorkspaceRoot: () => boolean
  isBrowserModeActive: () => boolean
  getCurrentVisibleToolSurfaceProfile: (
    toolName: string
  ) => LooseOptional<ToolVisibleSurfaceProfileId>
  getCurrentVisibleToolNames?: () => string[]
  execution: LooseOptional<ToolExecutionPolicyExecution>
  orchestrator?: LooseOptional<ToolOrchestratorApi>
}

interface RuntimeToolIssue {
  severity: 'requires_diagnosis'
  action: 'model_report_diagnosis_then_continue_or_stop'
  requiredClassification: Array<'system_or_runtime_bug' | 'model_decision_issue'>
  systemBugBehavior: string
  modelDecisionBehavior: string
}

interface ToolFailureResult {
  error: string
  reason: string
  toolName: string
  code?: string
  details?: Record<string, unknown>
  nextActions?: string[]
  toolSpaceRecovery?: ToolSpaceRecoveryGuide
  runtimeToolIssue?: RuntimeToolIssue
}

type AnyVelaTool = ToolExecutionPolicyTool<any>

function issuePathKey(path: readonly PropertyKey[]): string {
  return path.map(String).join('.')
}

function readIssueExpected(issue: {
  message: string
  expected?: unknown
  code?: unknown
}): Nullable<string> {
  if (isString(issue.expected)) {
    return issue.expected.toLowerCase()
  }

  const message = issue.message.toLowerCase()
  if (message.includes('expected array')) return 'array'
  if (message.includes('expected object')) return 'object'
  if (message.includes('expected number')) return 'number'
  if (message.includes('expected boolean')) return 'boolean'
  return null
}

function readPathValue(root: unknown, path: readonly PropertyKey[]): unknown {
  let current = root
  for (const segment of path) {
    if (!isObject(current) && !isArray(current)) {
      return undefined
    }
    current = (current as Record<PropertyKey, unknown>)[segment]
  }
  return current
}

function writePathValue(root: unknown, path: readonly PropertyKey[], value: unknown): boolean {
  if (path.isEmpty) return false

  let current = root
  for (const segment of path.slice(0, -1)) {
    if (!isObject(current) && !isArray(current)) {
      return false
    }
    current = (current as Record<PropertyKey, unknown>)[segment]
  }

  if (!isObject(current) && !isArray(current)) {
    return false
  }
  const lastSegment = path[path.length - 1]
  if (!isPresent(lastSegment)) {
    return false
  }
  ;(current as Record<PropertyKey, unknown>)[lastSegment] = value
  return true
}

function cloneJsonLikeValue(value: unknown): unknown {
  if (isArray(value)) {
    return value.map((item) => cloneJsonLikeValue(item))
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneJsonLikeValue(item)])
    )
  }
  return value
}

function parseJsonString(value: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(value) }
  } catch {
    return { ok: false }
  }
}

function normalizeStringForExpectedType(
  value: string,
  expected: Nullable<string>
): { changed: boolean; value: unknown } {
  const trimmed = value.trim()
  if (trimmed.isEmpty) {
    return { changed: false, value }
  }

  if (expected === 'array' || expected === 'object') {
    const parsed = parseJsonString(trimmed)
    if (!parsed.ok) return { changed: false, value }
    if (expected === 'array' && isArray(parsed.value)) {
      return { changed: true, value: parsed.value }
    }
    if (expected === 'object' && isPlainObject(parsed.value)) {
      return { changed: true, value: parsed.value }
    }
    return { changed: false, value }
  }

  if (expected === 'number' && /^-?(?:\d+|\d*\.\d+)$/.test(trimmed)) {
    const number = Number(trimmed)
    return Number.isFinite(number) ? { changed: true, value: number } : { changed: false, value }
  }

  if (expected === 'boolean') {
    switch (trimmed) {
      case 'true': {
        return { changed: true, value: true }
      }
      case 'false': {
        return { changed: true, value: false }
      }
      default: {
        return { changed: false, value }
      }
    }
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = parseJsonString(trimmed)
    if (parsed.ok && (isPlainObject(parsed.value) || isArray(parsed.value))) {
      return { changed: true, value: parsed.value }
    }
  }

  return { changed: false, value }
}

function normalizeArgsFromSchemaIssues(
  args: Record<string, unknown>,
  issues: ToolSchemaIssue[]
): { args: Record<string, unknown>; changed: boolean } {
  const next = cloneJsonLikeValue(args)
  if (!isPlainObject(next)) {
    return { args, changed: false }
  }

  let changed = false
  const seen = new Set<string>()
  for (const issue of issues) {
    const key = issuePathKey(issue.path)
    if (seen.has(key)) continue
    seen.add(key)

    const current = readPathValue(next, issue.path)
    if (!isString(current)) continue

    const normalized = normalizeStringForExpectedType(current, readIssueExpected(issue))
    if (!normalized.changed) continue

    changed = writePathValue(next, issue.path, normalized.value) || changed
  }

  return { args: next, changed }
}

function replaceRecordContents(
  target: Record<string, unknown>,
  source: Record<string, unknown>
): void {
  for (const key of Object.keys(target)) {
    delete target[key]
  }
  Object.assign(target, source)
}

function formatToolSchemaIssues(
  issues: Array<{ path: PropertyKey[]; message: string }>
): ToolSchemaIssueDetail[] {
  return issues.slice(0, 3).map((issue) => ({
    path: issuePathKey(issue.path),
    message: issue.message,
  }))
}

function validateToolArgsWithNormalization<TInput>(
  schema: ToolSchema<TInput>,
  args?: Record<string, unknown>
): ToolArgsValidationResult<TInput> {
  let current = args ?? {}
  let normalized = !isPresent(args)
  let lastResult = schema.safeParse(current)

  for (let pass = 0; pass < 5 && !lastResult.success; pass += 1) {
    const next = normalizeArgsFromSchemaIssues(current, lastResult.error.issues)
    if (!next.changed) {
      break
    }
    current = next.args
    normalized = true
    lastResult = schema.safeParse(current)
  }

  if (lastResult.success) {
    return {
      success: true,
      data: lastResult.data,
      args: current,
      normalized,
    }
  }

  return {
    success: false,
    error: lastResult.error,
    issues: formatToolSchemaIssues(lastResult.error.issues),
  }
}

function hasSchemaIssueText(issues: string, patterns: string[]): boolean {
  const normalized = issues.toLowerCase()

  return patterns.some((pattern) => normalized.includes(pattern.toLowerCase()))
}

function describeToolArgsValidationHint(toolName: string, issues: string): string {
  if (toolName === 'velaros_workspace_list_files') {
    return 'velaros_workspace_list_files requires an explicit result limit. Use maxDepth, not depth; query/glob/extensions filters must include maxDepth. '
  }

  if (toolName === 'velaros_workspace_read') {
    const rangeHint = hasSchemaIssueText(issues, ['ranges', 'startline', 'endline'])
      ? 'Line windows use range:{startLine,endLine}; ranges and top-level startLine/endLine are not schema fields. '
      : ''
    const depthHint = hasSchemaIssueText(issues, ['maxdepth', 'depth'])
      ? 'velaros_workspace_read reads file contents and does not accept directory traversal fields like maxDepth; use velaros_workspace_list_files for directory discovery. '
      : ''

    return `Whole-file reads must be bounded: pass maxChars and/or maxBytes, or range:{startLine,endLine}. ${rangeHint}${depthHint}Rejections here are schema/policy, not transport truncation. If the argument object looks syntactically incomplete (cut mid-token), retry the tool call. `
  }

  return 'If the argument JSON looks incomplete (cut off mid-field), the model stream may have been truncated and retrying may help; ' +
    'otherwise correct parameters to satisfy the schema. '
}

function buildSchemaValidationNextActions(
  toolName: string,
  issueDetails: readonly ToolSchemaIssueDetail[] = []
): string[] {
  const pageId = `tool:${toolName}`
  const issues = issueDetails.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
  const actions = [
    `先调用 tool_read(ids:["${pageId}"], detail:"schema_preview") 获取权威 inputSchema；不要根据工具名或相似工具猜字段。`,
    `删除 inputSchema.properties 未声明的字段，再按 required/properties 重建 args。`,
    `重试时：visible 工具直接调用；loadable 工具偶发一次可用 tool_reflect，连续使用先 tool_replace(pageIn:["${pageId}"])。`,
  ]

  if (toolName === 'velaros_workspace_list_files') {
    actions.unshift(
      'velaros_workspace_list_files 的 limit 是必传返回上限，例如 limit:40。',
      'velaros_workspace_list_files 的深度字段是 maxDepth，不是 depth；使用 query、glob 或 extensions 时必须同时传 maxDepth。'
    )
  }

  if (toolName === 'velaros_workspace_read') {
    actions.unshift(
      'velaros_workspace_read 必须传 paths，并用 range:{startLine,endLine}、maxChars、maxBytes 或 allowUnbounded:true 限界；单文件也用 paths 数组。'
    )
    if (hasSchemaIssueText(issues, ['ranges', 'startline', 'endline'])) {
      actions.unshift(
        'velaros_workspace_read 的行窗口字段是 range:{startLine,endLine}；不支持 ranges 或顶层 startLine/endLine。多文件不同范围请分多次调用。'
      )
    }
    if (hasSchemaIssueText(issues, ['maxdepth', 'depth'])) {
      actions.unshift(
        'velaros_workspace_read 不支持 maxDepth；要列目录或按深度发现路径，请改用 velaros_workspace_list_files。'
      )
    }
  }

  return actions
}

interface ToolExecutionRequest {
  /** 模型生成的 tool call id。 */
  toolCallId: string
  /** 工具名。 */
  toolName: string
  /** 模型生成的工具参数。 */
  args?: Record<string, unknown>
  /** 本轮基础 ToolContext。 */
  baseContext: ToolExecutionPolicyContext
  /** 当前工具独立的取消信号。 */
  abortSignal: AbortSignal
  /** 模型发出调用时冻结的 orchestrator phase 快照。 */
  orchestratorSnapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
  /** Registry 可用性过滤范围；普通调用只允许 enabled，反射代理可请求 all 以覆盖 loadable 工具。 */
  availabilityScope?: ToolAvailabilityScope
}

interface ToolExecutionPrepared {
  /** 通过 Registry 找到的工具定义。 */
  tool: AnyVelaTool
  /** 模型发出调用时激活的工具表面；为空则使用主 schema。 */
  selectedSurface?: LooseOptional<ToolExecutionPolicySurface<any, any>>
  /** 为当前工具覆写过 log/abortSignal 的上下文。 */
  toolContext: ToolExecutionPolicyContext
  /** 运行时准入时使用的 orchestrator 快照。 */
  orchestratorSnapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
  /** 运行时准入时解析出的工具副作用。 */
  orchestratorEffect?: LooseOptional<ToolEffectDescriptor>
}

type ToolExecutionDecision =
  | {
      allowed: true
      prepared: ToolExecutionPrepared
    }
  | {
      allowed: false
      error: string
    }

interface ToolExecutionSuccessInput {
  toolName: string
  args: Record<string, unknown>
  output: unknown
  toolContext: ToolExecutionPolicyContext
}

interface ToolExecutionFailureInput {
  toolName: string
  error: AppError
  isConcurrencySafe: boolean
}

/**
 * 工具执行策略。
 *
 * ToolExecutor 负责排队和并发；本类负责单个工具“能不能执行、怎样执行”：
 * - 查工具是否存在。
 * - 做上下文可见性/权限过滤。
 * - 检测重复工具调用。
 * - 执行 zod 参数校验。
 * - 处理会话级工具类别授权。
 * - 记录 coding session 状态和 sibling cancel 策略。
 */
class ToolExecutionPolicy {
  /** 需要用户首次批准后才能在当前会话持续使用的工具类别。 */
  private readonly sessionApprovalToolCategories = new Set<ToolCategoryId>(['office'])

  constructor(private readonly toolRegistry: ToolExecutionPolicyRegistry) {}

  private resolveToolSurface(
    tool: AnyVelaTool,
    context: ToolExecutionPolicyContext,
    toolName: string
  ): LooseOptional<ToolExecutionPolicySurface<any, any>> {
    const visibleSurfaceProfile = context.getCurrentVisibleToolSurfaceProfile(toolName)
    if (visibleSurfaceProfile === 'base') {
      return null
    }
    if (visibleSurfaceProfile) {
      return tool.surfaces![visibleSurfaceProfile]!
    }

    const activeProfile = context.codingSession.getToolSurfaceProfile()
    for (const profileId of getToolSurfaceFallbackChain(activeProfile)) {
      const surface = tool.surfaces?.[profileId]
      if (surface) {
        return surface
      }
    }

    return null
  }

  private validateAndNormalizeToolInput(input: {
    tool: AnyVelaTool
    selectedSurface?: LooseOptional<ToolExecutionPolicySurface<any, any>>
    args?: Record<string, unknown>
    toolContext: ToolExecutionPolicyContext
  }): ToolArgsValidationResult<any> {
    const selectedSurface = input.selectedSurface
    if (!selectedSurface) {
      return validateToolArgsWithNormalization(input.tool.schema, input.args)
    }

    const surfaceResult = validateToolArgsWithNormalization(selectedSurface.schema, input.args)
    if (!surfaceResult.success) {
      return surfaceResult
    }

    const normalizedInput = selectedSurface.normalize
      ? selectedSurface.normalize(surfaceResult.data, input.toolContext)
      : surfaceResult.data
    const baseArgs = isPlainObject(normalizedInput) ? normalizedInput : {}
    const baseResult = validateToolArgsWithNormalization(input.tool.schema, baseArgs)
    if (!baseResult.success) {
      return baseResult
    }

    return {
      ...baseResult,
      normalized: true,
    }
  }

  /** 准备执行工具；返回 allowed=false 时 ToolExecutor 会把 error 作为 tool result。 */
  public prepareExecution(request: ToolExecutionRequest): ToolExecutionDecision {
    const tool = this.toolRegistry.get(request.toolName)
    if (!tool) {
      return {
        allowed: false,
        error: `No such tool: ${request.toolName}`,
      }
    }

    const toolContext = this.createToolContext(
      request.baseContext,
      request.toolName,
      request.abortSignal
    )
    const selectedSurface = this.resolveToolSurface(tool, toolContext, request.toolName)
    const requestArgs = request.args ?? {}
    // 某些工具调用可被 CodingSessionTracker 判定为重复，直接返回提示给模型。
    const redundantToolCallMessage = toolContext.codingSession.getRedundantToolCallMessage(
      request.toolName,
      requestArgs
    )
    if (redundantToolCallMessage) {
      // 拦截事件落 log，便于线下排障：当模型卡在"反复同参重试"或"重复加载能力"时，
      // 在 ToolExecutionPolicy 这条 tag 下能直接搜到所有被拦截的调用、message 前缀和
      // toolName。message 截短到 200 字符以免日志膨胀。
      executionPolicyLog.info('redundant tool call intercepted', {
        toolName: request.toolName,
        toolCallId: request.toolCallId,
        message: redundantToolCallMessage.slice(0, 200),
      })
      return {
        allowed: false,
        error: redundantToolCallMessage,
      }
    }

    // 再走一遍 Registry 可见性过滤，覆盖权限、系统禁用、角色 allowList、isAvailable。
    // 反射代理会对 loadable 目标传入 all；普通直接调用仍固定为 enabled。
    const available = this.toolRegistry.listAvailable(
      toolContext,
      [request.toolName],
      request.availabilityScope ?? 'enabled'
    )
    if (!available.some((entry) => entry.name === request.toolName)) {
      return {
        allowed: false,
        error: `Tool is not available in the current context: ${request.toolName}`,
      }
    }

    const normalizedForPolicy = this.validateAndNormalizeToolInput({
      tool,
      selectedSurface,
      args: request.args,
      toolContext,
    })
    const policyArgs = normalizedForPolicy.success ? normalizedForPolicy.args : requestArgs
    if (
      request.args &&
      !selectedSurface &&
      normalizedForPolicy.success &&
      normalizedForPolicy.normalized
    ) {
      replaceRecordContents(request.args, normalizedForPolicy.args)
    }

    const orchestratorSnapshot = this.resolveOrchestratorSnapshot(request, toolContext)
    const descriptor = this.toolRegistry.getDescriptor(request.toolName)
    const evaluation = evaluateAndRecordOrchestratorToolPolicy({
      toolCallId: request.toolCallId,
      toolName: request.toolName,
      tool,
      args: policyArgs,
      toolContext,
      categoryId: descriptor?.categoryId,
      snapshot: orchestratorSnapshot,
    })
    if (!evaluation.decision.allowed && orchestratorSnapshot) {
      return {
        allowed: false,
        error: formatOrchestratorDenial({
          toolName: request.toolName,
          snapshot: orchestratorSnapshot,
          decision: evaluation.decision,
        }),
      }
    }

    return {
      allowed: true,
      prepared: {
        tool,
        selectedSurface,
        toolContext,
        orchestratorSnapshot,
        orchestratorEffect: evaluation.effect,
      },
    }
  }

  /** 执行已经准备好的工具定义。 */
  public async executePrepared(
    prepared: ToolExecutionPrepared,
    args: Record<string, unknown> | undefined,
    toolName: string
  ): Promise<unknown> {
    // 在执行前用工具自身的 zod schema 校验参数完整性。
    // 当 LLM 流式传输中途被截断时，@ai-sdk 会将不完整的 JSON 解析为
    // 部分对象（例如 blocks 变成空数组），导致工具静默产出损坏的文件。
    // 在这里拦截为 VALIDATION，并把 schema issues 放进结构化工具失败结果。
    const parseResult = this.validateAndNormalizeToolInput({
      tool: prepared.tool,
      selectedSurface: prepared.selectedSurface,
      args,
      toolContext: prepared.toolContext,
    })
    if (!parseResult.success) {
      const issueDetails = parseResult.issues
      const issues = issueDetails.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
      const hint = describeToolArgsValidationHint(toolName, issues)
      throw new AppError(
        'VALIDATION',
        `Tool arguments validation failed for "${toolName}". ${hint}Schema errors: ${issues}`,
        parseResult.error,
        {
          schemaIssues: issueDetails,
          toolFailure: this.buildToolFailureResult(
            'schema_validation_failed',
            `参数结构不符合 ${toolName} 的 schema：${issues}`,
            toolName,
            {
              code: 'VALIDATION',
              details: { schemaIssues: issueDetails },
              nextActions: buildSchemaValidationNextActions(toolName, issueDetails),
            }
          ),
        }
      )
    }
    if (args && parseResult.normalized) {
      replaceRecordContents(args, parseResult.args)
    }

    const approvalSkipped = await this.ensureSessionToolApproval({
      toolName,
      toolContext: prepared.toolContext,
    })
    if (approvalSkipped) {
      // 用户拒绝授权时不执行工具，但返回结构化“已跳过”结果给模型。
      this.recordSuccess({
        toolName,
        args: parseResult.args,
        output: approvalSkipped,
        toolContext: prepared.toolContext,
      })
      return approvalSkipped
    }

    const output = await prepared.tool.execute(parseResult.data, prepared.toolContext)
    this.recordSuccess({
      toolName,
      args: parseResult.args,
      output,
      toolContext: prepared.toolContext,
    })
    return output
  }

  /**
   * 消费当前工具类别对应的 capability auto-approval notice（整会话只产生一次）。
   * 由 ToolExecutor.finalizeResult 调用，结果通过 emitNotice 推给 renderer，不再嵌入工具结果。
   */
  public consumePendingAutoApprovalNotice(
    toolName: string,
    toolContext: ToolExecutionPolicyContext
  ): LooseOptional<CapabilityAutoApprovalNotice> {
    const descriptor = this.toolRegistry.getDescriptor(toolName)
    const categoryId = descriptor?.categoryId
    if (!categoryId) return null
    return toolContext.codingSession.consumePendingAutoApprovalNotice(categoryId)
  }

  /** 记录成功/跳过结果，让 coding session 更新后续提醒和去重状态。 */
  public recordSuccess(input: ToolExecutionSuccessInput): void {
    input.toolContext.codingSession.recordToolResult(input.toolName, input.output)
    input.toolContext.codingSession.recordToolCallResult?.(input.toolName, input.args, input.output)
    this.updateOrchestratorTransactionState(input)
  }

  /**
   * 工具失败时回灌错误码到 coding session，让 deduper 能识别"模型忽视 hint 反复
   * 撞同样错误"的模式。只关心可恢复的领域错误（BASE_REVISION_MISMATCH 等）；
   * 系统级错误（NETWORK / EXECUTION_ABORTED）由其它机制处理。
   */
  public recordFailure(input: {
    toolName: string
    args: Record<string, unknown>
    error: AppError
    toolContext: ToolExecutionPolicyContext
  }): void {
    const reason = extractWorkspaceErrorReason(input.error)
    input.toolContext.codingSession.recordToolCallFailure(input.toolName, input.args, {
      code: input.error.code,
      reason,
    })
  }

  /**
   * 决定是否取消其他正在运行的 sibling 工具。
   *
   * 规则：
   * - EXECUTION_ABORTED / EXECUTION_DENIED 等终止类错误 → 无条件 abort，不管并发安全性。
   * - 普通 VALIDATION / NOT_FOUND / 工具逻辑错误 → 只报错给模型，不取消其他不相关文件的编辑。
   *   （之前的逻辑是 !isConcurrencySafe 就 abort，导致一个文件找不到目标就杀掉整批编辑。）
   */
  public shouldAbortSiblings(input: ToolExecutionFailureInput): boolean {
    // terminal 错误：整个 session 应停止；普通编辑/校验错误不再级联取消兄弟工具。
    return this.isTerminalExecutionError(input.error)
  }

  /** 这些错误表示执行应整体终止，而不是只作为普通工具错误交给模型修复。 */
  public isTerminalExecutionError(error: AppError): boolean {
    return error.code === 'EXECUTION_ABORTED' || error.code === 'EXECUTION_DENIED'
  }

  /** 将 workspace/kernel 原始错误映射为 orchestrator 稳定语义，仅在 orchestrator=on 时附加。 */
  public describeOrchestratorError(
    error: unknown,
    toolContext: ToolExecutionPolicyContext
  ): LooseOptional<string> {
    if (toolContext.orchestrator?.getSnapshot().mode !== 'on') {
      return null
    }

    const mapping = mapOrchestratorError(error)
    if (!mapping) {
      return null
    }

    return `${mapping.kind}:${mapping.route} (${mapping.sourceReason}). ${mapping.message}`
  }

  /** 把准入失败变成模型和 UI 都能读懂的结构化工具结果。 */
  public buildBlockedFailureResult(
    toolName: string,
    reason: string,
    toolContext: ToolExecutionPolicyContext
  ): ToolFailureResult {
    const tool = this.toolRegistry.get(toolName)
    if (!tool) {
      return this.buildToolFailureResult('tool_not_found', reason, toolName, {
        recovery: buildToolSpaceRecoveryGuide({ toolName }),
      })
    }

    const categoryId = this.toolRegistry.getDescriptor(toolName)?.categoryId
    if (categoryId) {
      const access = decideToolCategoryAccess(categoryId, {
        roleId: toolContext.role.id,
        browserModeActive: toolContext.isBrowserModeActive(),
        hasWorkspaceRoot: toolContext.hasWorkspaceRoot(),
      })
      if (!access.allowed) {
        const categoryLabel = ToolCategoryDefinitions[categoryId]?.label ?? categoryId
        const unavailableReason =
          access.reason === 'browser-mode-isolation'
            ? `当前处于 browser mode，${categoryLabel}未激活；请先退出浏览器会话或切换到项目工作区。`
            : `当前未激活项目工作区，${categoryLabel}无法使用；请先切换到项目工作区。`
        return this.buildToolFailureResult('tool_unavailable', unavailableReason, toolName, {
          details: {
            categoryId,
            unavailableReason: access.reason,
          },
          recovery: buildToolSpaceRecoveryGuide({
            toolName,
            categoryId,
            unavailableReason: access.reason,
          }),
        })
      }
    }

    if (/not available|不可使用|不可用/i.test(reason)) {
      return this.buildToolFailureResult('tool_unavailable', reason, toolName, {
        details: optionalWhenLazy(categoryId, () => ({ categoryId })),
        recovery: buildToolSpaceRecoveryGuide({ toolName, categoryId }),
      })
    }

    return this.buildToolFailureResult('tool_blocked', reason, toolName, {
      details: optionalWhenLazy(categoryId, () => ({ categoryId })),
    })
  }

  /** 把执行异常变成结构化工具结果，避免失败路径显示为 null。 */
  public buildExecutionFailureResult(toolName: string, error: AppError): ToolFailureResult {
    const embeddedFailure = this.readEmbeddedToolFailure(error.context.toolFailure)
    if (embeddedFailure) {
      return this.withRuntimeToolIssue(embeddedFailure)
    }

    const workspaceReason = extractWorkspaceErrorReason(error)
    const details: Record<string, unknown> = {}
    if (workspaceReason) {
      details.workspaceReason = workspaceReason
    }
    if (error.code) {
      details.code = error.code
    }

    return this.buildToolFailureResult(
      error.code === 'EXECUTION_ABORTED'
        ? 'tool_cancelled'
        : error.code === 'EXECUTION_DENIED'
          ? 'tool_denied'
          : 'tool_execution_failed',
      error.message,
      toolName,
      {
        code: error.code,
        details: optionalWhen(!Object.keys(details).isEmpty, details),
      }
    )
  }

  /** 获取工具所属类别 ID，供 emitToolStart 携带 categoryId 给前端。 */
  public getToolCategoryId(toolName: string): LooseOptional<ToolCategoryId> {
    return this.toolRegistry.getDescriptor(toolName)?.categoryId
  }

  /**
   * 获取工具角色（如 `control`）。
   * 供 ToolExecutor 判定嵌套/包装调用（timed/chain/reflect）是否触达控制类工具——
   * 控制/编排类工具（dispatch_agent、update_plan、show_user_action_cards 等）不应被嵌套调用。
   */
  public getToolRole(toolName: string): LooseOptional<ToolRole> {
    return this.toolRegistry.getDescriptor(toolName)?.role
  }

  /** 查询工具自己的并发安全声明；声明抛错时按不安全处理。 */
  public resolveConcurrencySafe(toolName: string, input: Record<string, unknown>): boolean {
    const definition = this.toolRegistry.get(toolName)
    if (!definition?.isConcurrencySafe) {
      return false
    }

    try {
      return definition.isConcurrencySafe(input)
    } catch (err) {
      // 工具自定义的并发安全判定函数抛错 → 仍然按不安全处理；但必须留下日志，
      // 否则 tool author 永远没办法知道 isConcurrencySafe 实现里挂了什么异常。
      logRuntime
        .tag('ToolExecutionPolicy')
        .warn('isConcurrencySafe threw, treating tool as unsafe', {
          toolName,
          error: err,
        })
      return false
    }
  }

  /** 对需要会话级批准的工具类别弹确认；批准后同类工具本会话不再重复问。 */
  private async ensureSessionToolApproval(input: {
    toolName: string
    toolContext: ToolExecutionPolicyContext
  }): Promise<LooseOptional<Record<string, unknown>>> {
    const descriptor = this.toolRegistry.getDescriptor(input.toolName)
    const categoryId = descriptor?.categoryId
    if (!categoryId || !this.sessionApprovalToolCategories.has(categoryId)) {
      return null
    }

    if (input.toolContext.codingSession.hasSessionToolCategoryApproval(categoryId)) {
      return null
    }

    const categoryLabel = ToolCategoryDefinitions[categoryId]?.label ?? categoryId
    const execution = input.toolContext.execution!

    // awaitConfirmationDecision 不会在拒绝时自动终止执行，模型可以拿到拒绝原因继续处理。
    const decision = await execution.awaitConfirmationDecision(
      this.formatSessionToolApprovalMessage({
        toolName: input.toolName,
        categoryId,
        categoryLabel,
      }),
      input.toolContext.abortSignal
    )

    if (!decision.approved) {
      return {
        approved: false,
        skipped: true,
        changed: false,
        categoryId,
        toolName: input.toolName,
        rejectionMessage: decision.message,
        message: decision.message?.trim()
          ? `用户拒绝授权 ${categoryLabel} 工具，并说明：${decision.message.trim()}`
          : `用户拒绝授权 ${categoryLabel} 工具。`,
      }
    }

    input.toolContext.codingSession.grantSessionToolCategoryApproval?.(categoryId)
    return null
  }

  /** 生成会话级工具类别授权卡片文案。 */
  private formatSessionToolApprovalMessage(input: {
    toolName: string
    categoryId: ToolCategoryId
    categoryLabel: string
  }): string {
    return [
      '工具授权请求',
      `类型：${input.categoryLabel}`,
      `工具：${input.toolName}`,
      `授权范围：当前会话内的全部 ${input.categoryLabel} 工具`,
      '同意后，本会话内同类工具不再重复询问。',
      '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
    ].join('\n')
  }

  private buildToolFailureResult(
    error: string,
    reason: string,
    toolName: string,
    options: {
      code?: string
      details?: Record<string, unknown>
      nextActions?: string[]
      recovery?: ToolSpaceRecoveryGuide
    } = {}
  ): ToolFailureResult {
    const result: ToolFailureResult = {
      error,
      reason,
      toolName,
    }

    if (options.code) {
      result.code = options.code
    }
    if (options.details) {
      result.details = options.details
    }
    if (options.nextActions?.length) {
      result.nextActions = options.nextActions
    }
    if (options.recovery) {
      result.nextActions = options.recovery.nextActions
      result.toolSpaceRecovery = options.recovery
    }

    return this.withRuntimeToolIssue(result)
  }

  private withRuntimeToolIssue(result: ToolFailureResult): ToolFailureResult {
    if (!this.shouldAnnotateRuntimeToolIssue(result) || result.runtimeToolIssue) {
      return result
    }

    const existingNextActions = result.nextActions ?? []
    return {
      ...result,
      runtimeToolIssue: {
        severity: 'requires_diagnosis',
        action: 'model_report_diagnosis_then_continue_or_stop',
        requiredClassification: ['system_or_runtime_bug', 'model_decision_issue'],
        systemBugBehavior:
          '如果归因是工具描述、schema、注册、运行态可用性或系统编排问题，先向用户报告根因并停止依赖该问题工具的原任务，等待修复或用户确认。',
        modelDecisionBehavior:
          '如果归因是模型自己的调用顺序、参数猜测、未先读取 schema 或并行编排判断问题，先向用户说明当时为什么这么做，再用修正后的流程继续推进。',
      },
      nextActions: [
        '先归因本次工具问题属于 system_or_runtime_bug 还是 model_decision_issue，并把判断依据告诉用户。',
        '若是 system_or_runtime_bug：报告工具/链路、入参、实际/期望、根因和建议修复位置；停止依赖该问题工具的原任务。',
        '若是 model_decision_issue：说明自己为什么做出该调用/编排决策，然后保留已有恢复线索继续执行。',
        ...existingNextActions,
      ],
    }
  }

  private shouldAnnotateRuntimeToolIssue(result: ToolFailureResult): boolean {
    return [
      'schema_validation_failed',
      'tool_unavailable',
      'tool_not_found',
      'tool_call_invalid',
      'tool_chain_invalid',
    ].includes(result.error)
  }

  private readEmbeddedToolFailure(value: unknown): Nullable<ToolFailureResult> {
    if (!isObject(value)) {
      return null
    }
    const record = value as Partial<ToolFailureResult>
    if (!isNonBlankString(record.error) || !isNonBlankString(record.reason)) {
      return null
    }
    const result: ToolFailureResult = {
      error: record.error.trim(),
      reason: record.reason.trim(),
      toolName: readStringScalar(record.toolName) ?? 'unknown',
    }
    const code = optionalWhen(isNonBlankString, record.code)?.trim()
    const details = optionalWhen(isObject, record.details) as Record<string, unknown> | undefined
    const nextActions = optionalWhen(isArray, record.nextActions)?.filter(isString)
    const toolSpaceRecovery = optionalWhen(isObject, record.toolSpaceRecovery) as
      | ToolSpaceRecoveryGuide
      | undefined
    if (code) {
      result.code = code
    }
    if (details) {
      result.details = details
    }
    if (nextActions) {
      result.nextActions = nextActions
    }
    if (toolSpaceRecovery) {
      result.toolSpaceRecovery = toolSpaceRecovery
    }
    return result
  }

  /** 为单个工具派生上下文：使用独立 abortSignal 和工具专属日志 tag。 */
  private createToolContext(
    baseContext: ToolExecutionPolicyContext,
    toolName: string,
    abortSignal: AbortSignal
  ): ToolExecutionPolicyContext {
    return {
      ...baseContext,
      abortSignal,
      log: logRuntime.tag(`Tool:${toolName}`),
    }
  }

  private resolveOrchestratorSnapshot(
    request: ToolExecutionRequest,
    toolContext: ToolExecutionPolicyContext
  ): LooseOptional<OrchestratorRuntimeSnapshot> {
    const snapshot = request.orchestratorSnapshot ?? toolContext.orchestrator?.getSnapshot()
    return snapshot ? cloneOrchestratorSnapshot(snapshot) : null
  }

  private updateOrchestratorTransactionState(input: ToolExecutionSuccessInput): void {
    const orchestrator = input.toolContext.orchestrator
    if (!orchestrator || orchestrator.getSnapshot().mode !== 'on') {
      return
    }

    if (input.toolName === 'velaros_workspace_prepare_edit') {
      const transactionId = this.extractTransactionId(input.output)
      if (transactionId) {
        orchestrator.bindActiveTransaction(transactionId)
      }
      return
    }

    if (input.toolName === 'velaros_workspace_amend_edit') {
      const transactionId = this.extractTransactionId(input.output)
      if (transactionId) {
        orchestrator.bindActiveTransaction(transactionId)
      }
      return
    }

    if (input.toolName === 'velaros_workspace_commit_edit') {
      const transactionId = this.extractTransactionId(input.output)
      if (transactionId) {
        orchestrator.bindActiveTransaction(transactionId)
        const output = isObject(input.output) ? input.output : null
        if (isTrue((output as Nullable<Record<string, unknown>>)?.applied)) {
          orchestrator.markTransactionApplied(transactionId)
        }
      }
      return
    }

    if (input.toolName === 'velaros_workspace_apply_edit') {
      const transactionId =
        this.extractTransactionId(input.args) ?? this.extractTransactionId(input.output)
      if (transactionId) {
        orchestrator.markTransactionApplied(transactionId)
      }
      return
    }

    if (input.toolName === 'velaros_workspace_rollback') {
      const transactionId =
        this.extractTransactionId(input.args) ?? this.extractTransactionId(input.output)
      if (transactionId) {
        orchestrator.markTransactionRolledBack(transactionId)
      }
    }
  }

  private extractTransactionId(value: unknown): LooseOptional<string> {
    if (!value || !isObject(value)) {
      return null
    }
    const record = value as TransactionIdRecord
    return readStringScalar(record.transactionId)
  }
}

export { ToolExecutionPolicy }
export type {
  ToolExecutionDecision,
  ToolExecutionPolicyContext,
  ToolExecutionPolicyExecution,
  ToolExecutionPolicyRegistry,
  ToolExecutionPolicyTool,
  ToolExecutionPrepared,
  ToolFailureResult,
}
export { formatToolSchemaIssues, validateToolArgsWithNormalization }
export type { ToolArgsValidationResult, ToolSchemaIssueDetail }
