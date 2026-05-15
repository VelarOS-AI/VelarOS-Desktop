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
    categoryId?: ToolCategoryId | null
  }>
}

interface CodingSessionTrackerOptions {
  toolCategoryToolNames?: CodingSessionToolCategoryToolNames
  promptFeaturePolicy?: RuntimePromptFeaturePolicy
  workspaceKernelExternalTouchCooldownMs?: number
  normalizeWorkspaceRelativePath?: (raw: string) => string | null
}

function normalizeWorkspaceRelativePathForTracker(raw: string): string | null {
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
  private latestVerificationStatus: WorkspaceVerificationStatus | null = null
  private activeVerificationFailure: CodingVerificationFailure | null = null
  private readonly passedVerificationFingerprintsByVersion = new Map<number, Set<string>>()
  private readonly enabledToolCategories: Set<ToolCategoryId>
  private readonly enabledPromptFeatures: Set<ChatPromptFeatureId>
  private readonly sessionApprovedToolCategories = new Set<ToolCategoryId>()
  private readonly toolCategoryToolNames: CodingSessionToolCategoryToolNames
  private readonly inspectionTools: Set<string>
  private readonly verificationTools: Set<string>
  private readonly promptFeaturePolicy: RuntimePromptFeaturePolicy
  private readonly workspaceKernelExternalTouchCooldownMs: number
  private readonly normalizeWorkspaceRelativePath: (raw: string) => string | null
  /** auto-approve 时预置的全局一次性 notice，第一个工具调用消费后清空，整会话只展示一次。 */
  private pendingGlobalAutoApprovalNotice: CapabilityAutoApprovalNotice | null = null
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
  private boundToolContext: CodingSessionToolContext | null = null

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
    if (freshAutoApprovedCategories.length > 0) {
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
        created: change['created'] === true,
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

    if (toolName !== 'velaros_workspace_read') return

    const snapSingle = record['snapshot']
    if (snapSingle && typeof snapSingle === 'object') {
      const s = snapSingle as Record<string, unknown>
      if (typeof s.path === 'string' && typeof s.revision === 'string') {
        this.workspaceHeadRevisionByPath.set(s.path, s.revision)
        this.externallyTouchedPaths.delete(s.path)
      }
    }

    const files = record['files']
    if (!Array.isArray(files)) return
    for (const item of files) {
      if (!item || typeof item !== 'object') continue
      const snap = (item as Record<string, unknown>)['snapshot']
      if (!snap || typeof snap !== 'object') continue
      const s = snap as Record<string, unknown>
      if (typeof s.path === 'string' && typeof s.revision === 'string') {
        this.workspaceHeadRevisionByPath.set(s.path, s.revision)
        this.externallyTouchedPaths.delete(s.path)
      }
    }
  }

  /** 返回会话内已知的最新内核 revision（路径 → revision）。 */
  getWorkspaceRevisionHints(): Record<string, string> {
    return Object.fromEntries(this.workspaceHeadRevisionByPath)
  }

  getWorkspaceExternallyTouchedPaths(): readonly string[] {
    return [...this.externallyTouchedPaths]
  }

  notifyExternalFilesystemTouches(relativePaths: readonly string[]): void {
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
  getRecentFileChanges() {
    return [...this.recentFileChanges]
  }

  recordToolResult(toolName: string, result: unknown): void {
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

  recordToolCallResult(toolName: string, args: Record<string, unknown>, result: unknown): void {
    this.toolCallDeduper.recordIdempotentToolCall(toolName, args)

    const fingerprint = this.buildVerificationToolFingerprint(toolName, args)
    if (!fingerprint || !this.isPassedVerificationResult(toolName, result)) {
      return
    }

    this.getPassedVerificationFingerprintsForCurrentVersion().add(fingerprint)
  }

  getRedundantToolCallMessage(toolName: string, args: Record<string, unknown>): string | null {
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

    const fingerprint = this.buildVerificationToolFingerprint(toolName, args)
    if (!fingerprint) {
      return null
    }

    if (args.allowRepeat === true) {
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

  finalizeReminderConsumeResult(result: RuntimeReminderConsumeResult | null): void {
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
  attachToolContext(toolContext: CodingSessionToolContext): void {
    this.boundToolContext = toolContext
    this.capabilityToolNamesResolver = (category) => {
      // 优先用 ToolContext.listTools('all') —— 反映本运行时真实可见的工具集合。
      const visible = toolContext
        .listTools('all')
        .filter((tool) => tool.categoryId === category)
        .map((tool) => tool.name)
      if (visible.length) {
        return visible
      }
      // 回退：static catalog；保证测试/早期 boot 阶段也能渲染。
      return [...(this.toolCategoryToolNames[category] ?? [])]
    }
  }

  /** 给外部（如自动验证 helper）直接访问 scheduler 的能力，方便复用 producer。 */
  getReminderScheduler(): RuntimeReminderScheduler {
    return this.reminderScheduler
  }

  /** 构建调度器输入：把当前 snapshot / editVersion / 工具名解析器打包给 producer。 */
  buildReminderInput(options?: { autoVerificationMode?: AutoVerificationMode }): RuntimeReminderInput {
    return {
      toolContext: this.boundToolContext,
      snapshot: this.getSnapshot(),
      editVersion: this.editVersion,
      autoVerificationMode: options?.autoVerificationMode,
      capabilityToolNames: this.capabilityToolNamesResolver,
    }
  }

  recordVerificationReminderIssued(): void {
    if (this.editVersion > 0) {
      this.verificationReminderIssuedForVersion = this.editVersion
    }
  }

  recordVerificationPlanResult(result: WorkspaceVerificationRunResult): void {
    if (this.editVersion > 0) {
      this.lastVerificationVersion = this.editVersion
    }

    this.collectVerificationPlanResult(result)
  }

  recordVerificationFailure(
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
    this.appendVerificationNote(`${status} ${command}`)
  }

  getSnapshot(): CodingSessionSnapshot {
    return {
      modifiedPaths: Array.from(this.modifiedPaths),
      hasWorkspaceEdits: this.editVersion > 0,
      hasWorkspaceInspection: this.hasWorkspaceInspection,
      needsChangeInspection: this.editVersion > this.lastInspectionVersion,
      needsVerificationCommand: this.editVersion > this.lastVerificationVersion,
      reminderIssuedForCurrentEdits: this.reminderIssuedForVersion === this.editVersion,
      verificationReminderIssuedForCurrentEdits:
        this.verificationReminderIssuedForVersion === this.editVersion,
      latestVerificationStatus: this.latestVerificationStatus,
      activeVerificationFailure: this.activeVerificationFailure,
    }
  }

  mergeSnapshot(snapshot: CodingSessionSnapshot): void {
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
  }

  enableToolCategories(categories: ToolCategoryId[], _reason?: string): ToolCategoryId[] {
    categories.forEach((categoryId) => {
      this.enabledToolCategories.add(categoryId)
    })

    return this.getEnabledToolCategories()
  }

  disableToolCategories(categories: ToolCategoryId[], _reason?: string): ToolCategoryId[] {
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

  hasToolCategoryAccess(category: ToolCategoryId): boolean {
    return this.enabledToolCategories.has(category)
  }

  getEnabledToolCategories(): ToolCategoryId[] {
    return [...this.enabledToolCategories]
  }

  grantSessionToolCategoryApproval(category: ToolCategoryId, _reason?: string): ToolCategoryId[] {
    this.sessionApprovedToolCategories.add(category)
    return this.getSessionApprovedToolCategories()
  }

  hasSessionToolCategoryApproval(category: ToolCategoryId): boolean {
    return this.sessionApprovedToolCategories.has(category)
  }

  getSessionApprovedToolCategories(): ToolCategoryId[] {
    return [...this.sessionApprovedToolCategories]
  }

  /**
   * 消费全局 auto-approve notice（忽略 category 参数，兼容现有调用签名）。
   * 整会话只消费一次；消费后置 null，后续调用均返回 null。
   */
  consumePendingAutoApprovalNotice(_category: ToolCategoryId): CapabilityAutoApprovalNotice | null {
    const notice = this.pendingGlobalAutoApprovalNotice
    if (notice) {
      this.pendingGlobalAutoApprovalNotice = null
    }
    return notice ?? null
  }

  enablePromptFeatures(features: ChatPromptFeatureId[], _reason?: string): ChatPromptFeatureId[] {
    this.promptFeaturePolicy.normalize(features).forEach((feature) => {
      this.enabledPromptFeatures.add(feature)
    })

    return this.getEnabledPromptFeatures()
  }

  disablePromptFeatures(features: ChatPromptFeatureId[], _reason?: string): ChatPromptFeatureId[] {
    this.promptFeaturePolicy.normalize(features).forEach((feature) => {
      this.enabledPromptFeatures.delete(feature)
      if (feature === 'office') {
        this.sessionApprovedToolCategories.delete('office')
      }
    })

    return this.getEnabledPromptFeatures()
  }

  hasPromptFeatureAccess(feature: ChatPromptFeatureId): boolean {
    return this.enabledPromptFeatures.has(feature)
  }

  getEnabledPromptFeatures(): ChatPromptFeatureId[] {
    return [...this.enabledPromptFeatures]
  }

  getMemoryCandidate(): CodingSessionMemoryCandidate {
    const snapshot = this.getSnapshot()
    return {
      changedPaths: snapshot.modifiedPaths,
      inspectedAfterLatestEdit: !snapshot.needsChangeInspection,
      verifiedAfterLatestEdit: !snapshot.needsVerificationCommand,
      verificationStatus: this.latestVerificationStatus,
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

    this.latestVerificationStatus = verification.latestVerificationStatus
    this.activeVerificationFailure = verification.activeVerificationFailure
    verification.notes.forEach((note) => {
      this.appendVerificationNote(note)
    })
  }

  private collectVerificationPlanResult(result: unknown): void {
    const verification = this.verificationHelper.collectVerificationPlanResult(result)
    if (!verification) {
      return
    }

    this.latestVerificationStatus = verification.latestVerificationStatus
    this.activeVerificationFailure = verification.activeVerificationFailure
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

    const fingerprints = new Set<string>()
    this.passedVerificationFingerprintsByVersion.set(this.editVersion, fingerprints)
    return fingerprints
  }

  private buildVerificationToolFingerprint(
    toolName: string,
    args: Record<string, unknown>
  ): string | null {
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
