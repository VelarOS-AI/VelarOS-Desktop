import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type {
  AutoVerificationMode,
  CapabilityAutoApprovalNotice,
  ChatPromptFeatureId,
  ToolCategoryId,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'

import {
  CodingSessionEditResultHelper,
  CodingSessionVerificationHelper,
  CodingToolCallDeduper,
} from '../coding'
import type {
  CodingSessionSnapshot,
  ReminderCapabilityResolver,
  RuntimeReminderConsumeResult,
  RuntimeReminderInput,
} from '../reminders'
import {
  buildCategoryResolverFromStaticMap,
  BUILT_IN_CODING_REMINDER_PRODUCER_IDS,
  createBuiltInCodingReminderProducers,
  RuntimeReminderScheduler,
} from '../reminders'
import type { CodingVerificationFailure } from '../reminders/types'
import {
  DefaultEnabledToolCategories,
  defaultRuntimePromptFeaturePolicy,
  type RuntimePromptFeaturePolicy,
} from '../tools'

import type { CodingSessionMemoryCandidate } from './memory'

type CodingSessionToolCategoryToolNames = Partial<Record<ToolCategoryId, readonly string[]>>

interface CodingSessionToolContext {
  listTools(scope?: string): Array<{
    name: string
    categoryId?: LooseOptional<ToolCategoryId>
  }>
}

interface CodingSessionTrackerOptions {
  toolCategoryToolNames?: CodingSessionToolCategoryToolNames
  promptFeaturePolicy?: RuntimePromptFeaturePolicy
  workspaceKernelExternalTouchCooldownMs?: number
  normalizeWorkspaceRelativePath?: LooseOptional<(raw: string) => LooseOptional<string>>
}

function normalizeWorkspaceRelativePathForTracker(raw: string): LooseOptional<string> {
  const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!rel || rel.includes('..')) {
    return null
  }
  return rel
}

/**
 * CodingSessionTracker — 单次 Agent 执行内的编辑/检查/验证状态机。
 *
 * 主要职责：
 * 1. 用 `editVersion` 标记“当前这一批改动”：每次成功的 workspace-edit 工具调用 +1，
 *    随后 inspection / verification 工具会把 lastXxxVersion 推进到当前版本。
 *    当 `editVersion > lastInspectionVersion / lastVerificationVersion` 时，
 *    说明最新一批改动还没有检查或验证过，由此驱动 reminder / verification gate。
 * 2. 跟踪本会话已启用的工具类别、prompt feature 和会话级授权，
 *    供 ToolExecutionPolicy / ToolRegistry / prompt 段实时读取。
 * 3. 维护工具调用去重（CodingToolCallDeduper）、验证 fingerprint 去重和
 *    auto-approval notice 一次性消费机制。
 * 4. 把所有信号汇总成 CodingSessionSnapshot / CodingSessionMemoryCandidate，
 *    供 prompt 上下文、自动验证 gate 和最终 memory 持久化使用。
 *
 * 该实例与一次 streamSoloMode 调用同生命周期；跨 turn 的工具类别授权由
 * AgentRunner.sessionApprovalRegistry 在外层负责恢复/保存。
 */
class CodingSessionTracker {
  /** 当前编辑批次版本号；每次成功的 workspace-edit 工具结果 +1。 */
  private editVersion = 0
  /** 已检查（read/list/diff 等）至的编辑版本；用于判断是否需要 inspection reminder。 */
  private lastInspectionVersion = 0
  /** 已验证（run_command / run_verification_plan）至的编辑版本。 */
  private lastVerificationVersion = 0
  /** 已发过 post-edit reminder 的编辑版本；同版本只发一次。 */
  private reminderIssuedForVersion = 0
  /** 已发过 verification reminder（remind 模式）的编辑版本。 */
  private verificationReminderIssuedForVersion = 0
  /** 本会话内是否调用过任何 workspace-inspect 工具；用于 preflight reminder 判断。 */
  private hasWorkspaceInspection = false
  private readonly modifiedPaths = new Set<string>()
  private readonly verificationNotes: string[] = []
  private latestVerificationStatus: LooseOptional<WorkspaceVerificationStatus> = null
  private activeVerificationFailure: LooseOptional<CodingVerificationFailure> = null
  /**
   * 连续 verification 失败次数。
   *
   * 每次 verification 报错 / 超时 +1，成功一次清零。reminder 文案在到达
   * `CodingVerificationConsecutiveFailureEscalationThreshold` 时升级为"建议停下来问用户"。
   */
  private consecutiveVerificationFailures = 0
  private readonly passedVerificationFingerprintsByVersion = new Map<number, Set<string>>()
  private readonly enabledToolCategories: Set<ToolCategoryId>
  private readonly enabledPromptFeatures: Set<ChatPromptFeatureId>
  private readonly sessionApprovedToolCategories = new Set<ToolCategoryId>()
  private readonly toolCategoryToolNames: CodingSessionToolCategoryToolNames
  private readonly inspectionTools: Set<string>
  private readonly verificationTools: Set<string>
  private readonly promptFeaturePolicy: RuntimePromptFeaturePolicy
  private readonly workspaceKernelExternalTouchCooldownMs: number
  private readonly normalizeWorkspaceRelativePath: (raw: string) => LooseOptional<string>
  /** auto-approve 时预置的全局一次性 notice，第一个工具调用消费后清空，整会话只展示一次。 */
  private pendingGlobalAutoApprovalNotice: LooseOptional<CapabilityAutoApprovalNotice> = null
  private readonly toolCallDeduper: CodingToolCallDeduper
  private readonly editResultHelper: CodingSessionEditResultHelper
  private readonly verificationHelper = new CodingSessionVerificationHelper()
  /**
   * 运行时提醒调度器：声明式管理 post-edit / 失败验证等动态提醒。
   */
  private readonly reminderScheduler = new RuntimeReminderScheduler(
    createBuiltInCodingReminderProducers()
  )
  /**
   * Tool context 解析器：可选注入，提供后用 ToolRegistry 派生可见工具名；
   * 没注入时回退到静态 ToolCategoryToolNames，避免测试场景必须 mock 完整 ToolContext。
   */
  private capabilityToolNamesResolver: ReminderCapabilityResolver
  /** 已绑定的 ToolContext，用于派生 capability resolver；可在 agent loop 启动时通过 attachToolContext 注入。 */
  private boundToolContext: LooseOptional<CodingSessionToolContext> = null

  constructor(
    initialCategories: ToolCategoryId[] = DefaultEnabledToolCategories,
    initialPromptFeatures: ChatPromptFeatureId[] = [],
    /** 跨 turn 恢复的已批准工具类别，避免每次发消息都重新询问授权。 */
    initialApprovedCategories: ToolCategoryId[] = [],
    /**
     * 本次新增的自动批准类别（区别于跨 turn 恢复）。
     * 这些类别的首次工具调用需要向前端发出 notice 卡片。
     */
    freshAutoApprovedCategories: ToolCategoryId[] = [],
    options: CodingSessionTrackerOptions = {}
  ) {
    this.toolCategoryToolNames = options.toolCategoryToolNames ?? {}
    this.promptFeaturePolicy = options.promptFeaturePolicy ?? defaultRuntimePromptFeaturePolicy
    this.inspectionTools = new Set(this.toolCategoryToolNames['workspace-inspect'] ?? [])
    this.verificationTools = new Set(this.toolCategoryToolNames['workspace-execute'] ?? [])
    this.workspaceKernelExternalTouchCooldownMs =
      options.workspaceKernelExternalTouchCooldownMs ?? 750
    this.normalizeWorkspaceRelativePath =
      options.normalizeWorkspaceRelativePath ?? normalizeWorkspaceRelativePathForTracker
    this.editResultHelper = new CodingSessionEditResultHelper({
      editToolNames: this.toolCategoryToolNames['workspace-edit'] ?? [],
      officeToolNames: this.toolCategoryToolNames.office ?? [],
    })
    this.capabilityToolNamesResolver = buildCategoryResolverFromStaticMap(this.toolCategoryToolNames)
    this.enabledToolCategories = new Set<ToolCategoryId>(initialCategories)
    this.enabledPromptFeatures = new Set<ChatPromptFeatureId>(
      this.promptFeaturePolicy.normalize(initialPromptFeatures)
    )
    for (const category of initialApprovedCategories) {
      this.sessionApprovedToolCategories.add(category)
    }
    // 为本次新增的 auto-approve 类别预置全局唯一 notice；整个会话只展示一次，第一个工具调用消费。
    for (const category of freshAutoApprovedCategories) {
      this.sessionApprovedToolCategories.add(category)
    }
    if (!freshAutoApprovedCategories.isEmpty) {
      const approvedAt = Date.now()
      this.pendingGlobalAutoApprovalNotice = {
        id: `session-auto-approval:global:${approvedAt}`,
        categories: freshAutoApprovedCategories,
        promptFeatures: [],
        reason: '全局自动批准已开启',
        message: '已开启自动批准，所有工具均无需手动授权。可在设置页关闭此功能。',
        approvedAt,
      }
    }
    this.toolCallDeduper = new CodingToolCallDeduper({
      getEnabledToolCategories: () => this.enabledToolCategories,
      getEnabledPromptFeatures: () => this.enabledPromptFeatures,
      getSessionApprovedToolCategories: () => this.sessionApprovedToolCategories,
      promptFeaturePolicy: this.promptFeaturePolicy,
    })
  }

  private readonly recentFileChanges: Array<{
    toolName: string
    path: string
    created: boolean
    added: number
    removed: number
    changeId: string
  }> = []

  /** 本会话内各路径的最新 snapshot.revision（read / apply 结果刷新）。 */
  private readonly workspaceHeadRevisionByPath = new Map<string, string>()
  /** Workbench 保存 / 外部编辑器等待 sanitize 标记 stale read 的路径（posix 相对路径）。 */
  private readonly externallyTouchedPaths = new Set<string>()
  private kernelMutationCooldownUntil = 0

  /** 从工具结果中提取 fileChanges 描述符并追加到 recentFileChanges。 */
  private collectFileChanges(toolName: string, result: unknown): void {
    if (!result || typeof result !== 'object') return
    const record = result as Record<string, unknown>
    const raw = record['fileChanges']
    if (!Array.isArray(raw)) return
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const change = item as Record<string, unknown>
      if (typeof change['changeId'] !== 'string' || typeof change['path'] !== 'string') continue
      this.recentFileChanges.push({
        toolName,
        path: change['path'],
        created: Object.is(change['created'], true),
        added: typeof change['added'] === 'number' ? (change['added']) : 0,
        removed: typeof change['removed'] === 'number' ? (change['removed']) : 0,
        changeId: change['changeId'],
      })
    }
    // 只保留最近 60 条，避免长会话无限膨胀
    if (this.recentFileChanges.length > 60) {
      this.recentFileChanges.splice(0, this.recentFileChanges.length - 60)
    }
  }

  /**
   * 合并路径→revision（apply_edit.newRevisions 与 velaros_workspace_read 快照），
   * 供模型历史清洗阶段丢弃过期读结果。
   */
  private mergeWorkspaceRevisionHints(toolName: string, result: unknown): void {
    if (!result || typeof result !== 'object') return
    const record = result as Record<string, unknown>

    const nr = record['newRevisions']
    if (nr && typeof nr === 'object' && !Array.isArray(nr)) {
      for (const [path, rev] of Object.entries(nr as Record<string, unknown>)) {
        if (typeof path !== 'string' || typeof rev !== 'string') continue
        if (rev === 'deleted') {
          this.workspaceHeadRevisionByPath.delete(path)
          this.externallyTouchedPaths.delete(path)
        } else {
          this.workspaceHeadRevisionByPath.set(path, rev)
          this.externallyTouchedPaths.delete(path)
        }
      }
    }

    if (toolName !== WorkspaceKernelToolNames.read) return

    // 一次成功的 read 给两件事提供根据：
    //   1) 把会话级 revision map 推到磁盘最新
    //   2) 让 deduper 清掉所有"基于这条路径上次同参数失败"的拦截记忆
    // 后者保证：模型按 hint 重读后，下一次 prepare/apply 即使 args 跟之前完全相同，也能正常通过。
    const refreshedPaths: string[] = []

    const snapSingle = record['snapshot']
    if (snapSingle && typeof snapSingle === 'object') {
      const s = snapSingle as Record<string, unknown>
      if (typeof s.path === 'string' && typeof s.revision === 'string') {
        this.workspaceHeadRevisionByPath.set(s.path, s.revision)
        this.externallyTouchedPaths.delete(s.path)
        refreshedPaths.push(s.path)
      }
    }

    const files = record['files']
    if (Array.isArray(files)) {
      for (const item of files) {
        if (!item || typeof item !== 'object') continue
        const snap = (item as Record<string, unknown>)['snapshot']
        if (!snap || typeof snap !== 'object') continue
        const s = snap as Record<string, unknown>
        if (typeof s.path === 'string' && typeof s.revision === 'string') {
          this.workspaceHeadRevisionByPath.set(s.path, s.revision)
          this.externallyTouchedPaths.delete(s.path)
          refreshedPaths.push(s.path)
        }
      }
    }

    if (!refreshedPaths.isEmpty) {
      this.toolCallDeduper.notifyWorkspaceReadSucceeded(refreshedPaths)
    }
  }

  /** 返回会话内已知的最新内核 revision（路径 → revision）。 */
  public getWorkspaceRevisionHints(): Record<string, string> {
    return Object.fromEntries(this.workspaceHeadRevisionByPath)
  }

  public getWorkspaceExternallyTouchedPaths(): readonly string[] {
    return [...this.externallyTouchedPaths]
  }

  /**
   * 从上一轮 turn 结束时 push 到 WorkspaceTruthRegistry 的真值快照，把
   * revision map / external touch 集合灌进新 tracker。
   *
   * 用途：每次 streamSoloMode 都 new 一个 tracker，导致 turn-2 头部第一次
   * sanitize 时拿不到 turn-1 已经把文件推进的事实——history 里 turn-1 的 read
   * 结果（rev-1）原样进入 model context，模型可能误以为是最新，直接拿 rev-1
   * 当 baseRevision 调 prepare_edit → 在 kernel 那儿撞 BASE_REVISION_MISMATCH
   * 才被动反弹，浪费一整次工具往返。
   *
   * seed 不是真值的最终来源——turn 内任何成功的 read / apply 都会通过
   * `mergeWorkspaceRevisionHints` 继续推进；fs.watch 推过来的 external touch
   * 也仍然走 `notifyExternalFilesystemTouches`。seed 只提供"起点"。
   *
   * 多次调用会以"覆盖且不清空既有"为准——seed 是补字典，不是替换。这一点
   * 与 mergeSnapshot（按字段聚合）有意保持一致：seed 仅在 tracker 完全新建
   * 时调用一次，没有"reset 再 seed"的语义。
   */
  public seedWorkspaceTruth(snapshot: {
    workspaceRevisionByPath?: Readonly<Record<string, string>>
    workspaceExternallyTouchedPaths?: readonly string[]
  }): void {
    const { workspaceRevisionByPath, workspaceExternallyTouchedPaths } = snapshot
    if (workspaceRevisionByPath) {
      for (const [path, revision] of Object.entries(workspaceRevisionByPath)) {
        if (typeof path !== 'string' || typeof revision !== 'string') continue
        if (!path || !revision) continue
        // seed 期间不动 deduper 的失败记忆——tracker 刚建好还没有任何记忆，
        // 这里直接写 map 即可，避免无谓 dedupe 副作用。
        this.workspaceHeadRevisionByPath.set(path, revision)
      }
    }
    if (workspaceExternallyTouchedPaths) {
      for (const raw of workspaceExternallyTouchedPaths) {
        const rel = this.normalizeWorkspaceRelativePath(raw)
        if (!rel) continue
        // 上轮 turn 结束时挂的外部 touch 仍然有效——模型在 turn-2 看到对应路径
        // 的 read 结果时，sanitize 才能正确重写成 stale 占位。
        this.externallyTouchedPaths.add(rel)
      }
    }
  }

  /**
   * 把 fs.watch 收集到的外部文件系统 touch 灌进会话级"外部触碰集合"，
   * 后续 sanitize 会用它把对应路径的 read 重写成 stale 占位。
   *
   * 边界 case 说明：成功的 workspace edit 工具会触发本进程内核自己的写盘，
   * fs.watch 会把这次写盘当成"外部 touch"回声送进来。为了避免把 kernel 自己
   * 的写入误标为外部修改、进而把刚刚返回 fresh revision 的那条 read 重写成 stale，
   * 这里在 mutation cooldown 期内一律丢弃推入。
   *
   * 已知短板：cooldown 之内的"真·外部写入"（用户在外部编辑器手动改文件，
   * 时间窗刚好跟一次 apply_edit 重合）也会被一并丢弃。这是 best-effort 取舍：
   *  - cooldown 之外、下一轮 sanitize 时会自然捕获到（fs.watch 仍在监听）；
   *  - 模型若紧接着调 apply_edit，workspace kernel 的 BASE_REVISION_MISMATCH 是硬保底；
   * 因此该缝隙不会破坏数据完整性，只是 stale 提示可能晚一轮才生效。
   */
  public notifyExternalFilesystemTouches(relativePaths: readonly string[]): void {
    if (Date.now() < this.kernelMutationCooldownUntil) {
      return
    }

    for (const raw of relativePaths) {
      const rel = this.normalizeWorkspaceRelativePath(raw)
      if (!rel) continue
      this.externallyTouchedPaths.add(rel)
    }
  }

  /** 返回本会话内所有已记录的文件变更，供 get_session_edit_log 使用。 */
  public getRecentFileChanges() {
    return [...this.recentFileChanges]
  }

  public recordToolResult(toolName: string, result: unknown): void {
    if (this.editResultHelper.isSkippedOrUnchangedResult(result)) {
      return
    }

    if (this.editResultHelper.isNonCodingArtifactEdit(toolName, result)) {
      return
    }

    this.mergeWorkspaceRevisionHints(toolName, result)

    if (this.editResultHelper.isWorkspaceEditTool(toolName)) {
      this.kernelMutationCooldownUntil = Date.now() + this.workspaceKernelExternalTouchCooldownMs
      this.editVersion += 1
      this.resetVerificationStateForEdits()
      this.collectModifiedPaths(result)
      this.collectFileChanges(toolName, result)
      return
    }

    if (this.inspectionTools.has(toolName)) {
      this.hasWorkspaceInspection = true
    }

    if (this.editVersion === 0) {
      return
    }

    if (this.inspectionTools.has(toolName)) {
      this.lastInspectionVersion = this.editVersion
      return
    }

    if (this.verificationTools.has(toolName)) {
      this.lastVerificationVersion = this.editVersion
      this.collectVerificationNotes(toolName, result)
    }
  }

  public recordToolCallResult(toolName: string, args: Record<string, unknown>, result: unknown): void {
    this.toolCallDeduper.recordIdempotentToolCall(toolName, args)
    // 工作区编辑工具成功后，如果上次同工具同参数刚失败过，那条失败记忆已经无意义——
    // 不同参数说明模型已经按 hint 换了路径；这里主动通知 deduper 自检并清记忆。
    this.toolCallDeduper.notifyWorkspaceEditToolSuccess(toolName, args)

    const fingerprint = this.buildVerificationToolFingerprint(toolName, args)
    if (!fingerprint || !this.isPassedVerificationResult(toolName, result)) {
      return
    }

    this.getPassedVerificationFingerprintsForCurrentVersion().add(fingerprint)
  }

  // 返回 `string | null`（而不是 LooseOptional）是有意为之：消费方 ToolCodingSessionApi 的契约就是
  // "没拦截就是 null"，dedupe 各分支的实际返回也只会是 string 或 null。把签名收窄之后，main 进程那侧
  // 把 CodingSessionTracker 直接 assign 给 ToolCodingSessionApi 就不会再因为 undefined 不能 narrow 到
  // null 而炸 TS2322。
  public getRedundantToolCallMessage(toolName: string, args: Record<string, unknown>): Nullable<string> {
    const redundantPromptFeatureMessage = this.toolCallDeduper.getRedundantPromptFeatureMessage(
      toolName,
      args
    )
    if (redundantPromptFeatureMessage) {
      return redundantPromptFeatureMessage
    }

    const repeatedIdempotentMessage = this.toolCallDeduper.getRepeatedIdempotentToolCallMessage(
      toolName,
      args
    )
    if (repeatedIdempotentMessage) {
      return repeatedIdempotentMessage
    }

    // 工作区编辑工具不在幂等白名单里，但"上一次同参数刚抛 BASE_REVISION_MISMATCH、
    // 这次原封不动重试"也是一种重复调用：拦截下来给模型升级提示，避免反复白跑内核校验。
    const repeatedWorkspaceEditFailureMessage =
      this.toolCallDeduper.getRepeatedWorkspaceEditFailureMessage(toolName, args)
    if (repeatedWorkspaceEditFailureMessage) {
      return repeatedWorkspaceEditFailureMessage
    }

    const fingerprint = this.buildVerificationToolFingerprint(toolName, args)
    if (!fingerprint) {
      return null
    }

    if (Object.is(args.allowRepeat, true)) {
      return null
    }

    if (!this.getPassedVerificationFingerprintsForCurrentVersion().has(fingerprint)) {
      return null
    }

    return [
      '已拦截重复验证：同一轮改动后已经成功运行过相同的验证步骤。',
      '不要再次运行同一个验证命令；请改为检查 diff/变更文件，或者直接总结当前结果、验证状态和剩余风险。',
      '只有在新增编辑、验证失败被修复、或用户明确要求重复验证时，才需要重新运行。',
    ].join('\n')
  }

  /**
   * 工作区编辑工具失败时由 ExecutionPolicy 调用——把"哪个工具、什么参数、什么错误"
   * 记到 deduper 里，下次原封不动重试时拦截升级提示。
   */
  public recordToolCallFailure(
    toolName: string,
    args: Record<string, unknown>,
    error: { code?: LooseOptional<string>; reason?: LooseOptional<string> }
  ): void {
    const reason = error.reason ?? error.code
    this.toolCallDeduper.recordWorkspaceEditFailure(toolName, args, reason)
  }

  public finalizeReminderConsumeResult(result: LooseOptional<RuntimeReminderConsumeResult>): void {
    if (!result) {
      return
    }

    if (result.producerId === BUILT_IN_CODING_REMINDER_PRODUCER_IDS.postEditFinishing) {
      this.reminderIssuedForVersion = this.editVersion
    }

    if (result.producerId === BUILT_IN_CODING_REMINDER_PRODUCER_IDS.verificationRemindMode) {
      this.recordVerificationReminderIssued()
    }
  }

  /** 允许 agent loop 启动时把 ToolContext 绑入 tracker，用于派生当前可见工具名。 */
  public attachToolContext(toolContext: CodingSessionToolContext): void {
    this.boundToolContext = toolContext
    this.capabilityToolNamesResolver = (category) => {
      // 优先用 ToolContext.listTools('all') —— 反映本运行时真实可见的工具集合。
      const visible = toolContext
        .listTools('all')
        .filter((tool) => tool.categoryId === category)
        .map((tool) => tool.name)
      if (!visible.isEmpty) {
        return visible
      }
      // 回退：static catalog；保证测试/早期 boot 阶段也能渲染。
      return [...(this.toolCategoryToolNames[category] ?? [])]
    }
  }

  /** 给外部（如自动验证 helper）直接访问 scheduler 的能力，方便复用 producer。 */
  public getReminderScheduler(): RuntimeReminderScheduler {
    return this.reminderScheduler
  }

  /** 构建调度器输入：把当前 snapshot / editVersion / 工具名解析器打包给 producer。 */
  public buildReminderInput(options?: { autoVerificationMode?: AutoVerificationMode }): RuntimeReminderInput {
    return {
      toolContext: this.boundToolContext,
      snapshot: this.getSnapshot(),
      editVersion: this.editVersion,
      autoVerificationMode: options?.autoVerificationMode,
      capabilityToolNames: this.capabilityToolNamesResolver,
    }
  }

  public recordVerificationReminderIssued(): void {
    if (this.editVersion > 0) {
      this.verificationReminderIssuedForVersion = this.editVersion
    }
  }

  public recordVerificationPlanResult(result: WorkspaceVerificationRunResult): void {
    if (this.editVersion > 0) {
      this.lastVerificationVersion = this.editVersion
    }

    this.collectVerificationPlanResult(result)
  }

  public recordVerificationFailure(
    command: string,
    status: Extract<WorkspaceVerificationStatus, 'failed' | 'timed-out'>,
    issues: string[]
  ): void {
    if (this.editVersion > 0) {
      this.lastVerificationVersion = this.editVersion
    }

    this.latestVerificationStatus = status
    this.activeVerificationFailure = {
      command,
      status,
      issues: issues.slice(0, 5),
    }
    this.consecutiveVerificationFailures += 1
    this.appendVerificationNote(`${status} ${command}`)
  }

  public getSnapshot(): CodingSessionSnapshot {
    return {
      modifiedPaths: Array.from(this.modifiedPaths),
      hasWorkspaceEdits: this.editVersion > 0,
      hasWorkspaceInspection: this.hasWorkspaceInspection,
      needsChangeInspection: this.editVersion > this.lastInspectionVersion,
      needsVerificationCommand: this.editVersion > this.lastVerificationVersion,
      reminderIssuedForCurrentEdits: this.reminderIssuedForVersion === this.editVersion,
      verificationReminderIssuedForCurrentEdits:
        this.verificationReminderIssuedForVersion === this.editVersion,
      // 内部存的是 LooseOptional<>（允许 undefined），但 snapshot 公共契约只暴露 `T | null`；
      // 这里用 `?? null` 把 undefined 收敛掉，下游消费就不用同时处理两种空值形态。
      latestVerificationStatus: (isPresent(this.latestVerificationStatus) ? this.latestVerificationStatus : null),
      activeVerificationFailure: (isPresent(this.activeVerificationFailure) ? this.activeVerificationFailure : null),
      consecutiveVerificationFailures: this.consecutiveVerificationFailures,
    }
  }

  public mergeSnapshot(snapshot: CodingSessionSnapshot): void {
    snapshot.modifiedPaths.forEach((path) => {
      this.modifiedPaths.add(path)
    })

    if (snapshot.hasWorkspaceInspection) {
      this.hasWorkspaceInspection = true
    }

    if (snapshot.hasWorkspaceEdits) {
      this.editVersion += 1
      if (!snapshot.needsChangeInspection) {
        this.lastInspectionVersion = this.editVersion
      }
      if (!snapshot.needsVerificationCommand) {
        this.lastVerificationVersion = this.editVersion
      }
      if (snapshot.reminderIssuedForCurrentEdits) {
        this.reminderIssuedForVersion = this.editVersion
      }
      if (snapshot.verificationReminderIssuedForCurrentEdits) {
        this.verificationReminderIssuedForVersion = this.editVersion
      }
    }

    if (snapshot.latestVerificationStatus) {
      this.latestVerificationStatus = snapshot.latestVerificationStatus
    }

    if (snapshot.activeVerificationFailure) {
      this.activeVerificationFailure = {
        command: snapshot.activeVerificationFailure.command,
        status: snapshot.activeVerificationFailure.status,
        issues: [...snapshot.activeVerificationFailure.issues],
      }
      this.appendVerificationNote(
        `${snapshot.activeVerificationFailure.status} ${snapshot.activeVerificationFailure.command}`
      )
    }

    if (
      typeof snapshot.consecutiveVerificationFailures === 'number' &&
      snapshot.consecutiveVerificationFailures > this.consecutiveVerificationFailures
    ) {
      this.consecutiveVerificationFailures = snapshot.consecutiveVerificationFailures
    }
  }

  public enableToolCategories(categories: ToolCategoryId[], _reason?: string): ToolCategoryId[] {
    categories.forEach((categoryId) => {
      this.enabledToolCategories.add(categoryId)
    })

    return this.getEnabledToolCategories()
  }

  public disableToolCategories(categories: ToolCategoryId[], _reason?: string): ToolCategoryId[] {
    const protectedIds = new Set(DefaultEnabledToolCategories)
    for (const categoryId of categories) {
      if (protectedIds.has(categoryId)) {
        continue
      }
      this.enabledToolCategories.delete(categoryId)
      if (categoryId === 'office') {
        this.sessionApprovedToolCategories.delete('office')
      }
    }

    return this.getEnabledToolCategories()
  }

  public hasToolCategoryAccess(category: ToolCategoryId): boolean {
    return this.enabledToolCategories.has(category)
  }

  public getEnabledToolCategories(): ToolCategoryId[] {
    return [...this.enabledToolCategories]
  }

  public grantSessionToolCategoryApproval(category: ToolCategoryId, _reason?: string): ToolCategoryId[] {
    this.sessionApprovedToolCategories.add(category)
    return this.getSessionApprovedToolCategories()
  }

  public hasSessionToolCategoryApproval(category: ToolCategoryId): boolean {
    return this.sessionApprovedToolCategories.has(category)
  }

  public getSessionApprovedToolCategories(): ToolCategoryId[] {
    return [...this.sessionApprovedToolCategories]
  }

  /**
   * 消费全局 auto-approve notice（忽略 category 参数，兼容现有调用签名）。
   * 整会话只消费一次；消费后置 null，后续调用均返回 null。
   */
  // 返回 `T | null`（而非 LooseOptional）与 ToolCodingSessionApi 契约对齐——既然 pending 的存值就是
  // `T | null`，对外暴露 undefined 没必要，反而会让消费方在 `??` / `===` 之间二选一时纠结。
  public consumePendingAutoApprovalNotice(_category: ToolCategoryId): Nullable<CapabilityAutoApprovalNotice> {
    const notice = (isPresent(this.pendingGlobalAutoApprovalNotice) ? this.pendingGlobalAutoApprovalNotice : null)
    if (notice) {
      this.pendingGlobalAutoApprovalNotice = null
    }
    return notice
  }

  public enablePromptFeatures(features: ChatPromptFeatureId[], _reason?: string): ChatPromptFeatureId[] {
    this.promptFeaturePolicy.normalize(features).forEach((feature) => {
      this.enabledPromptFeatures.add(feature)
    })

    return this.getEnabledPromptFeatures()
  }

  public disablePromptFeatures(features: ChatPromptFeatureId[], _reason?: string): ChatPromptFeatureId[] {
    this.promptFeaturePolicy.normalize(features).forEach((feature) => {
      this.enabledPromptFeatures.delete(feature)
      if (feature === 'office') {
        this.sessionApprovedToolCategories.delete('office')
      }
    })

    return this.getEnabledPromptFeatures()
  }

  public hasPromptFeatureAccess(feature: ChatPromptFeatureId): boolean {
    return this.enabledPromptFeatures.has(feature)
  }

  public getEnabledPromptFeatures(): ChatPromptFeatureId[] {
    return [...this.enabledPromptFeatures]
  }

  public getMemoryCandidate(): CodingSessionMemoryCandidate {
    const snapshot = this.getSnapshot()
    return {
      changedPaths: snapshot.modifiedPaths,
      inspectedAfterLatestEdit: !snapshot.needsChangeInspection,
      verifiedAfterLatestEdit: !snapshot.needsVerificationCommand,
      // 候选 candidate 的契约只允许 `status | null`；内部 LooseOptional 里 undefined 与 null 等价，
      // 这里显式收敛成 null 让消费端不必再去判空两种形态。
      verificationStatus: (isPresent(this.latestVerificationStatus) ? this.latestVerificationStatus : null),
      verificationNotes: [...this.verificationNotes],
    }
  }

  private resetVerificationStateForEdits(): void {
    this.latestVerificationStatus = null
    this.activeVerificationFailure = null
  }

  private collectModifiedPaths(result: unknown): void {
    this.editResultHelper.extractModifiedPaths(result).forEach((path) => {
      this.modifiedPaths.add(path)
    })
  }

  private collectVerificationNotes(toolName: string, result: unknown): void {
    const verification = this.verificationHelper.collectVerificationToolResult(toolName, result)
    if (!verification) {
      return
    }

    this.applyVerificationCollectionResult(verification)
  }

  private collectVerificationPlanResult(result: unknown): void {
    const verification = this.verificationHelper.collectVerificationPlanResult(result)
    if (!verification) {
      return
    }

    this.applyVerificationCollectionResult(verification)
  }

  /**
   * 把 verification helper 抽出来的结果灌进会话状态——同时维护"连续失败计数"。
   *
   * 命中失败 / timed-out → +1；命中 passed → 清零。其它状态（unknown）保持不变，
   * 避免不明确的状态把计数器误重置。
   */
  private applyVerificationCollectionResult(
    verification: { latestVerificationStatus: LooseOptional<WorkspaceVerificationStatus>; activeVerificationFailure: LooseOptional<CodingVerificationFailure>; notes: string[] }
  ): void {
    this.latestVerificationStatus = verification.latestVerificationStatus
    this.activeVerificationFailure = verification.activeVerificationFailure
    if (verification.latestVerificationStatus === 'passed') {
      this.consecutiveVerificationFailures = 0
    } else if (
      verification.latestVerificationStatus === 'failed' ||
      verification.latestVerificationStatus === 'timed-out'
    ) {
      this.consecutiveVerificationFailures += 1
    }
    verification.notes.forEach((note) => {
      this.appendVerificationNote(note)
    })
  }

  private appendVerificationNote(note: string): void {
    if (!note || this.verificationNotes.includes(note)) {
      return
    }

    this.verificationNotes.push(note)
    if (this.verificationNotes.length > 8) {
      this.verificationNotes.splice(0, this.verificationNotes.length - 8)
    }
  }

  private getPassedVerificationFingerprintsForCurrentVersion(): Set<string> {
    const existing = this.passedVerificationFingerprintsByVersion.get(this.editVersion)
    if (existing) {
      return existing
    }

    // editVersion 持续递增，老 version 上挂的 fingerprint Set 不再被读到（recordToolResult
    // 只会写当前 editVersion）。这里在新建一条桶位时做一次 LRU 清理：只保留最近若干个
    // editVersion 的 fingerprints，防止长时段 session 里 Map 无限膨胀。
    // 上限取一个比较保守的值——verification reminder 只关心"自上次成功 verify 起累积的
    // 失败指纹"，往远历史看意义不大；保留 8 个 editVersion 已经足以覆盖 turn 内回看场景。
    const MaxRetainedEditVersions = 8
    if (this.passedVerificationFingerprintsByVersion.size >= MaxRetainedEditVersions) {
      // Map 的 keys 迭代顺序就是插入顺序，因为 editVersion 单调递增，最早插入的就是最小的。
      // 把多余的"老 version"挨个删掉，直到回到 MaxRetainedEditVersions - 1，再 set 当前版本就刚好达到上限。
      const iter = this.passedVerificationFingerprintsByVersion.keys()
      while (this.passedVerificationFingerprintsByVersion.size >= MaxRetainedEditVersions) {
        const next = iter.next()
        if (next.done) break
        this.passedVerificationFingerprintsByVersion.delete(next.value)
      }
    }

    const fingerprints = new Set<string>()
    this.passedVerificationFingerprintsByVersion.set(this.editVersion, fingerprints)
    return fingerprints
  }

  private buildVerificationToolFingerprint(
    toolName: string,
    args: Record<string, unknown>
  ): LooseOptional<string> {
    return this.verificationHelper.buildVerificationToolFingerprint(toolName, args)
  }

  private isPassedVerificationResult(toolName: string, result: unknown): boolean {
    return this.verificationHelper.isPassedVerificationResult(toolName, result)
  }
}

export type {
  CodingSessionMemoryCandidate,
  CodingSessionToolCategoryToolNames,
  CodingSessionToolContext,
  CodingSessionTrackerOptions,
}
export { CodingSessionTracker }
