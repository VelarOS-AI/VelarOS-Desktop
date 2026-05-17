import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { ChatPromptFeatureId, ToolCategoryId } from '@velaros/core/types'

import {
  defaultRuntimePromptFeaturePolicy,
  type RuntimePromptFeaturePolicy,
} from '../tools/prompt-feature-policy'

const IDEMPOTENT_TOOL_CALLS = new Set([
  'enable_tool_categories',
  'disable_tool_categories',
  'update_plan',
])

/**
 * 工作区编辑类工具——这些工具不是幂等（同参数两次调用，第二次"语义上是新的一次编辑"），
 * 但若紧跟上一次失败、用**完全相同的参数**再来一次，就是模型在"忽视 hint 反复尝试"，
 * 该被拦截下来并升级提示。这里跟幂等拦截走两条独立路径。
 */
const WorkspaceEditTools = new Set<string>([
  WorkspaceKernelToolNames.prepareEdit,
  WorkspaceKernelToolNames.applyEdit,
])

/** 哪些错误码会被记成"模型重试时应该拦截"的工作区编辑失败。 */
const RecordableWorkspaceEditFailureReasons = new Set<string>([
  'BASE_REVISION_MISMATCH',
  'NEED_REBASE',
  'STALE_SNAPSHOT',
])

interface CodingToolCallDeduperOptions {
  getEnabledToolCategories: () => ReadonlySet<ToolCategoryId>
  getEnabledPromptFeatures: () => ReadonlySet<ChatPromptFeatureId>
  getSessionApprovedToolCategories: () => ReadonlySet<ToolCategoryId>
  promptFeaturePolicy?: RuntimePromptFeaturePolicy
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

function normalizeToolCallFingerprintValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizeToolCallFingerprintValue)
  }

  if (!value || typeof value !== 'object') {
    return value
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nestedValue]) => [key, normalizeToolCallFingerprintValue(nestedValue)])
  )
}

function buildToolFingerprint(
  toolName: string,
  args: Record<string, unknown>
): LooseOptional<string> {
  if (!IDEMPOTENT_TOOL_CALLS.has(toolName)) {
    return null
  }

  if (toolName === 'enable_tool_categories' || toolName === 'disable_tool_categories') {
    return JSON.stringify({
      categories: readStringArray(args.categories).sort(),
      promptFeatures: readStringArray(args.promptFeatures).sort(),
    })
  }

  return toolName === 'update_plan' ? JSON.stringify(normalizeToolCallFingerprintValue(args.plan ?? args)) : JSON.stringify(normalizeToolCallFingerprintValue(args))
}

/**
 * 工作区编辑工具的失败指纹——key 化所有结构性参数，便于"完全相同参数"判断。
 *
 * 跟 `buildToolFingerprint` 分开是因为工作区编辑工具不在 `IDEMPOTENT_TOOL_CALLS` 白名单里
 * （它们不幂等），但失败重试的拦截条件需要的指纹算法相同。
 */
function buildWorkspaceEditFailureFingerprint(
  toolName: string,
  args: Record<string, unknown>
): LooseOptional<string> {
  if (!WorkspaceEditTools.has(toolName)) {
    return null
  }
  return JSON.stringify(normalizeToolCallFingerprintValue(args))
}

/**
 * 把工具入参里出现的工作区相对路径规范化为同一形态，便于"失败记忆 path 集合"和
 * "成功 read 返回的 path 集合"双向匹配。
 *
 * 与 `CodingSessionTracker.normalizeWorkspaceRelativePath` 的实现保持一致：
 *  - 反斜杠（Windows 风格）转成正斜杠；
 *  - 清掉前导斜杠（绝对路径被切成相对）；
 *  - trim 多余空白；
 *  - 含 `..` 的路径直接丢弃，避免穿越段干扰匹配。
 *
 * 这里在 dedupe 包里再写一份，是为了让 tool-dedupe 不依赖 tracker 内部实现细节，
 * 同时保证双侧 normalize 语义对齐——任何一侧改这套规则都得两边一起改。
 */
function normalizeWorkspacePathForDedupe(raw: string): LooseOptional<string> {
  const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!rel || rel.includes('..')) {
    return null
  }
  return rel
}

/** 从工作区编辑失败的 args 里挑出本次涉及的路径集合，便于 read 时按路径清失败记忆。 */
function collectWorkspaceEditFailurePaths(args: Record<string, unknown>): string[] {
  const paths: string[] = []
  const operations = args.operations
  if (Array.isArray(operations)) {
    for (const operation of operations) {
      if (!operation || typeof operation !== 'object') continue
      const op = operation as Record<string, unknown>
      const candidate = op.path ?? op.from
      if (typeof candidate === 'string' && candidate.trim()) {
        const normalized = normalizeWorkspacePathForDedupe(candidate)
        if (normalized) paths.push(normalized)
      }
    }
  }
  const transactionId = args.transactionId
  if (typeof transactionId === 'string' && transactionId.trim()) {
    // transactionId 是 kernel 给的 opaque ID，不走路径 normalize；前缀区分避免和真实路径冲突。
    paths.push(`tx:${transactionId.trim()}`)
  }
  return [...new Set(paths)]
}

/**
 * ToolCallDeduper — 拦截幂等工具的“重复刷屏”行为。
 *
 * 背景：模型有时会连续多次发出完全相同的 enable_tool_categories / disable_tool_categories / update_plan，
 * 既浪费 token 又会让用户看到大段重复输出。这里基于规范化后的入参指纹来：
 *  - 命中相同 fingerprint：返回提示文案，由调用方写入工具结果替代真正的执行；
 *  - enable_tool_categories 还会判断本次申请的能力是否其实已经开启（包含 office 的会话级授权），
 *    若已开启则返回 “redundant feature” 文案，引导模型直接调用具体工具。
 *
 * fingerprint 规范化通过 `normalizeToolCallFingerprintValue` 对对象 key 排序，
 * 保证模型用不同 key 顺序生成的参数仍可命中同一指纹。
 */
/** 单条工作区编辑失败记忆。 */
interface WorkspaceEditFailureMemory {
  fingerprint: string
  reason: string
  paths: readonly string[]
  recordedAt: number
}

class ToolCallDeduper {
  private readonly lastIdempotentToolCallFingerprints = new Map<string, string>()
  /**
   * 按工具名记下"上一次失败"的指纹和原因。
   *
   * 拦截语义：模型连续两次用**完全相同的参数**调同一个工作区编辑工具，且第一次已经
   * 抛出 `BASE_REVISION_MISMATCH` 等 stale evidence 类错误——这是"忽视 hint 反复尝试"
   * 的典型行为。命中即拦截，并升级提示文案。
   *
   * 失败记忆会在两种时机清掉：
   *  1. 用同名工具但**不同参数**成功调用（说明模型已经按 hint 走了新路径）；
   *  2. 同 path 的 `velaros_workspace_read` 成功返回新 snapshot（模型显式重读了）。
   * 这样保证拦截只针对"原封不动重试"，不影响真正的"先重读再换 revision 重新 prepare"。
   */
  private readonly lastWorkspaceEditFailures = new Map<string, WorkspaceEditFailureMemory>()
  private readonly promptFeaturePolicy: RuntimePromptFeaturePolicy

  constructor(private readonly options: CodingToolCallDeduperOptions) {
    this.promptFeaturePolicy = options.promptFeaturePolicy ?? defaultRuntimePromptFeaturePolicy
  }

  public recordIdempotentToolCall(toolName: string, args: Record<string, unknown>): void {
    const fingerprint = buildToolFingerprint(toolName, args)
    if (!fingerprint) {
      return
    }

    this.lastIdempotentToolCallFingerprints.set(toolName, fingerprint)
  }

  public getRepeatedIdempotentToolCallMessage(
    toolName: string,
    args: Record<string, unknown>
  ): LooseOptional<string> {
    const fingerprint = buildToolFingerprint(toolName, args)
    if (!fingerprint || this.lastIdempotentToolCallFingerprints.get(toolName) !== fingerprint) {
      return null
    }

    switch (toolName) {
      case 'update_plan': {
        return [
        '已拦截重复计划更新：当前计划内容与刚才完全相同。',
        '不要继续重复 update_plan；请直接调用实际执行工具推进任务，或在无法推进时说明阻塞点并询问用户。',
      ].join('\n')
      }
      case 'disable_tool_categories': {
        return [
        '已拦截重复的按需能力卸载：相同的分类或插件标记刚才已经处理过。',
        '不要继续重复 disable_tool_categories；若已收回能力，请继续下一步任务。',
      ].join('\n')
      }
      default: {
        return [
      '已拦截重复能力加载：相同的插件或工具分类刚才已经处理过。',
      '不要继续重复 enable_tool_categories；若能力已开放，请直接调用对应具体工具。',
    ].join('\n')
      }
    }
  }

  /**
   * 工作区编辑工具失败时调用——只有 stale evidence 类失败才会被记忆。
   *
   * 不是这一类失败（比如 SCOPE_VIOLATION、PERMISSION_DENIED 等）就跳过：这些错误
   * 不是"重读就能解决"的，拦截重试反而会掩盖真正的根因。
   */
  public recordWorkspaceEditFailure(
    toolName: string,
    args: Record<string, unknown>,
    reason: LooseOptional<string>
  ): void {
    if (!reason || !RecordableWorkspaceEditFailureReasons.has(reason)) {
      return
    }
    const fingerprint = buildWorkspaceEditFailureFingerprint(toolName, args)
    if (!fingerprint) {
      return
    }
    this.lastWorkspaceEditFailures.set(toolName, {
      fingerprint,
      reason,
      paths: collectWorkspaceEditFailurePaths(args),
      recordedAt: Date.now(),
    })
  }

  /**
   * 检查当前调用是否是"刚刚同参数失败、原封不动重试"——是则返回升级提示，
   * 由 ExecutionPolicy 当作 tool error 返给模型，省掉一次内核往返。
   */
  public getRepeatedWorkspaceEditFailureMessage(
    toolName: string,
    args: Record<string, unknown>
  ): LooseOptional<string> {
    const memory = this.lastWorkspaceEditFailures.get(toolName)
    if (!memory) {
      return null
    }
    const fingerprint = buildWorkspaceEditFailureFingerprint(toolName, args)
    if (!fingerprint || memory.fingerprint !== fingerprint) {
      return null
    }

    if (toolName === WorkspaceKernelToolNames.applyEdit) {
      return [
        `已拦截重复的 ${toolName}：上一次已经因为 ${memory.reason} 失败。`,
        '不要原封不动重试同一个 transactionId——该事务的 baseRevision 已经过期。',
        '请先 velaros_workspace_read 取最新 snapshot.revision，再 velaros_workspace_prepare_edit 准备新事务，再 apply。',
      ].join('\n')
    }

    return [
      `已拦截重复的 ${toolName}：上一次已经因为 ${memory.reason} 失败。`,
      '不要继续用同一组 baseRevision/path/operation 重试。',
      '请先 velaros_workspace_read（带 range 或 maxChars/maxBytes 上界）取最新 snapshot.revision，再用它作为 baseRevision 重新 prepare。',
    ].join('\n')
  }

  /** 成功调用同一工具但参数不同 → 上一次失败已经被新路径覆盖，清掉记忆。 */
  public notifyWorkspaceEditToolSuccess(
    toolName: string,
    args: Record<string, unknown>
  ): void {
    const memory = this.lastWorkspaceEditFailures.get(toolName)
    if (!memory) return
    const fingerprint = buildWorkspaceEditFailureFingerprint(toolName, args)
    if (!fingerprint || memory.fingerprint !== fingerprint) {
      this.lastWorkspaceEditFailures.delete(toolName)
    }
  }

  /**
   * 成功的 velaros_workspace_read 会清掉相关路径的所有编辑失败记忆——
   * 这表示模型已经按 hint 显式重读，可以让后续 prepare/apply 重新尝试。
   *
   * 两侧 path 都先走 `normalizeWorkspacePathForDedupe`，避免 read 返回 `foo.ts`、
   * 失败记忆里存的是 `./foo.ts` 这种"形态不一致导致匹配失败"的隐性 bug。
   */
  public notifyWorkspaceReadSucceeded(paths: readonly string[]): void {
    // 参数类型是 readonly string[]，TS 没把 Array.prototype.isEmpty 扩展声明到 ReadonlyArray，
    // 所以这里只能退回 length 判空——和扩展语义完全等价，不影响"全局扩展不准被等价替换"规则
    // （规则保护的是 *Array<T>* 上已有 isEmpty 调用方，不强制 readonly 视图也走扩展）。
    if (paths.length === 0 || this.lastWorkspaceEditFailures.size === 0) return
    const touched = new Set<string>()
    for (const raw of paths) {
      if (typeof raw !== 'string') continue
      const normalized = normalizeWorkspacePathForDedupe(raw)
      if (normalized) touched.add(normalized)
    }
    if (touched.size === 0) return

    for (const [toolName, memory] of this.lastWorkspaceEditFailures) {
      const overlaps = memory.paths.some((p) => touched.has(p))
      if (overlaps) {
        this.lastWorkspaceEditFailures.delete(toolName)
      }
    }
  }

  public getRedundantPromptFeatureMessage(
    toolName: string,
    args: Record<string, unknown>
  ): LooseOptional<string> {
    if (toolName !== 'enable_tool_categories') {
      return null
    }

    const requestedPromptFeatures = this.promptFeaturePolicy.normalize(
      readStringArray(args.promptFeatures) as ChatPromptFeatureId[]
    )
    const requestedCategories = [
      ...new Set([
        ...(readStringArray(args.categories) as ToolCategoryId[]),
        ...this.promptFeaturePolicy.getCategoriesForFeatures(requestedPromptFeatures),
      ]),
    ]
    const requestedCategoryPromptFeatures = requestedPromptFeatures.length
      ? []
      : this.promptFeaturePolicy.getFeaturesForCategories(requestedCategories)
    const requestedFeatures = this.promptFeaturePolicy.normalize([
      ...requestedPromptFeatures,
      ...requestedCategoryPromptFeatures,
    ])

    if (requestedCategories.isEmpty && requestedFeatures.isEmpty) {
      return null
    }

    const enabledToolCategories = this.options.getEnabledToolCategories()
    const enabledPromptFeatures = this.options.getEnabledPromptFeatures()
    const sessionApprovedToolCategories = this.options.getSessionApprovedToolCategories()
    const hasMissingCategory = requestedCategories.some(
      (categoryId) => !enabledToolCategories.has(categoryId)
    )
    const hasMissingFeature = requestedFeatures.some(
      (feature) => !enabledPromptFeatures.has(feature)
    )

    if (hasMissingCategory || hasMissingFeature) {
      return null
    }

    const requestsOfficeApproval =
      requestedCategories.includes('office') ||
      requestedFeatures.some((feature) => this.promptFeaturePolicy.isOfficeFeature(feature))
    if (requestsOfficeApproval && !sessionApprovedToolCategories.has('office')) {
      return null
    }

    return [
      '请求的插件或工具分类已经启用，无需重复加载。',
      '请停止申请插件，直接调用已开放的具体工具继续执行；例如 Office Word 任务应调用 create_word_document。',
    ].join('\n')
  }
}

export { buildToolFingerprint,ToolCallDeduper }
export type { CodingToolCallDeduperOptions }
export { ToolCallDeduper as CodingToolCallDeduper }
export { buildToolFingerprint as buildIdempotentToolCallFingerprint }
