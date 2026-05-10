import type {
  CodingVerificationFailure,
  CodingSessionSnapshot,
  ToolCodingSessionApi,
} from '../tools/ToolTypes'
import type { WorkspaceVerificationRunResult, WorkspaceVerificationStatus } from '@shared/types'
import type { CapabilityAutoApprovalNotice, ChatPromptFeatureId, ToolCategoryId } from '@shared/types'
import { ToolCategoryDefinitions } from '../tools/ToolCatalog'
import { DefaultEnabledToolCategories } from '../tools/ToolCatalog'
import {
  normalizePromptFeatures,
} from '../tools/utils/PromptFeatureToolAccess'
import { ToolCategoryToolNames } from '../tools/ToolCollections'
import { CodingToolCallDeduper } from './utils/CodingToolCallDeduper'
import { CodingSessionEditResultHelper } from './utils/CodingSessionEditResultHelper'
import { CodingSessionVerificationHelper } from './utils/CodingSessionVerificationHelper'

const INSPECTION_TOOLS = new Set(ToolCategoryToolNames['workspace-inspect'])
const VERIFICATION_TOOLS = new Set(ToolCategoryToolNames['workspace-execute'])

class CodingSessionTracker implements ToolCodingSessionApi {
  private editVersion = 0
  private lastInspectionVersion = 0
  private lastVerificationVersion = 0
  private reminderIssuedForVersion = 0
  private verificationReminderIssuedForVersion = 0
  private verificationFailureReminderIssuedForVersion = 0
  private hasWorkspaceInspection = false
  private readonly modifiedPaths = new Set<string>()
  private readonly verificationNotes: string[] = []
  private latestVerificationStatus: WorkspaceVerificationStatus | null = null
  private activeVerificationFailure: CodingVerificationFailure | null = null
  private readonly passedVerificationFingerprintsByVersion = new Map<number, Set<string>>()
  private readonly enabledToolCategories: Set<ToolCategoryId>
  private readonly enabledPromptFeatures: Set<ChatPromptFeatureId>
  private readonly sessionApprovedToolCategories = new Set<ToolCategoryId>()
  /** auto-approve 时新增的待展示 notice，每条只展示一次（首次使用对应工具时消费）。 */
  private readonly pendingAutoApprovalNotices = new Map<ToolCategoryId, CapabilityAutoApprovalNotice>()
  private readonly toolCallDeduper: CodingToolCallDeduper
  private readonly editResultHelper = new CodingSessionEditResultHelper()
  private readonly verificationHelper = new CodingSessionVerificationHelper()

  constructor(
    initialCategories: ToolCategoryId[] = DefaultEnabledToolCategories,
    initialPromptFeatures: ChatPromptFeatureId[] = [],
    /** 跨 turn 恢复的已批准工具类别，避免每次发消息都重新询问授权。 */
    initialApprovedCategories: ToolCategoryId[] = [],
    /**
     * 本次新增的自动批准类别（区别于跨 turn 恢复）。
     * 这些类别的首次工具调用需要向前端发出 notice 卡片。
     */
    freshAutoApprovedCategories: ToolCategoryId[] = []
  ) {
    this.enabledToolCategories = new Set<ToolCategoryId>(initialCategories)
    this.enabledPromptFeatures = new Set<ChatPromptFeatureId>(
      normalizePromptFeatures(initialPromptFeatures)
    )
    for (const category of initialApprovedCategories) {
      this.sessionApprovedToolCategories.add(category)
    }
    // 为本次新增的 auto-approve 类别预置待展示 notice，首次工具调用时消费。
    for (const category of freshAutoApprovedCategories) {
      this.sessionApprovedToolCategories.add(category)
      const label = ToolCategoryDefinitions[category]?.label ?? category
      const approvedAt = Date.now()
      this.pendingAutoApprovalNotices.set(category, {
        id: `session-auto-approval:${category}:${approvedAt}`,
        categories: [category],
        promptFeatures: [],
        reason: '全局自动批准已开启',
        message: `全局自动批准已允许 ${label} 工具在本会话中使用。`,
        approvedAt,
      })
    }
    this.toolCallDeduper = new CodingToolCallDeduper({
      getEnabledToolCategories: () => this.enabledToolCategories,
      getEnabledPromptFeatures: () => this.enabledPromptFeatures,
      getSessionApprovedToolCategories: () => this.sessionApprovedToolCategories,
    })
  }

  recordToolResult(toolName: string, result: unknown): void {
    if (this.editResultHelper.isSkippedOrUnchangedResult(result)) {
      return
    }

    if (this.editResultHelper.isNonCodingArtifactEdit(toolName, result)) {
      return
    }

    if (this.editResultHelper.isWorkspaceEditTool(toolName)) {
      this.editVersion += 1
      this.resetVerificationStateForEdits()
      this.collectModifiedPaths(result)
      return
    }

    if (INSPECTION_TOOLS.has(toolName)) {
      this.hasWorkspaceInspection = true
    }

    if (this.editVersion === 0) {
      return
    }

    if (INSPECTION_TOOLS.has(toolName)) {
      this.lastInspectionVersion = this.editVersion
      return
    }

    if (VERIFICATION_TOOLS.has(toolName)) {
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

  consumePostEditReminderMessage(): string | null {
    if (!this.shouldRequestReminder()) {
      return null
    }

    this.reminderIssuedForVersion = this.editVersion
    const changedPaths = Array.from(this.modifiedPaths).slice(0, 5)
    const changedPathText = changedPaths.length
      ? `当前已变更文件：${changedPaths.join(', ')}。\n`
      : ''

    return (
      `当前任务中你已经修改了工作区文件。\n` +
      changedPathText +
      `现在优先继续完成剩余实现，不要因为这条提醒立刻运行 typecheck/test/lint/build。\n` +
      `下一轮请尽量批量推进：用 \`read_files\` 一次读取相关文件，用 \`edit_file\` 一次提交同一文件的多个小改动，或在同一轮并行调用多个只读工具。\n` +
      `准备收尾时，再使用 \`git_diff\`、\`list_changed_files\`、\`read_file\` 或 \`read_files\` 检查改动结果。\n` +
      `验证只放在最终收尾阶段运行一次；如果需要挑选命令，先用 \`suggest_verification\`，最后再用 \`run_verification_plan\` 或 \`run_command\` 执行聚焦验证。`
    )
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

  consumeFailedVerificationReminderMessage(): string | null {
    if (this.editVersion === 0 || !this.activeVerificationFailure) {
      return null
    }

    if (this.verificationFailureReminderIssuedForVersion === this.editVersion) {
      return null
    }

    this.verificationFailureReminderIssuedForVersion = this.editVersion
    const changedPaths = Array.from(this.modifiedPaths).slice(0, 5)
    const issuePreview = this.activeVerificationFailure.issues.slice(0, 3)

    return [
      `你修改后的最近一次验证没有通过。`,
      `- 失败命令：\`${this.activeVerificationFailure.command}\``,
      `- 状态：${this.formatVerificationStatus(this.activeVerificationFailure.status)}`,
      changedPaths.length ? `- 已变更文件：${changedPaths.join(', ')}` : null,
      ...issuePreview.map((issue) => `- 问题：${issue}`),
      `请使用 \`git_diff\`、\`read_changed_files\`、\`read_files\` 或 \`analyze_change_impact\` 等工具检查失败原因。`,
      `然后要么修复问题并重新运行 \`${this.activeVerificationFailure.command}\`，要么在结束前明确说明该失败与本次改动无关。`,
    ]
      .filter((line): line is string => !!line)
      .join('\n')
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
   * 消费某个类别的 auto-approve notice。
   * 每条 notice 只消费一次；消费后从 pending 中删除，避免重复展示。
   */
  consumePendingAutoApprovalNotice(category: ToolCategoryId): CapabilityAutoApprovalNotice | null {
    const notice = this.pendingAutoApprovalNotices.get(category)
    if (notice) {
      this.pendingAutoApprovalNotices.delete(category)
    }
    return notice ?? null
  }

  enablePromptFeatures(features: ChatPromptFeatureId[], _reason?: string): ChatPromptFeatureId[] {
    normalizePromptFeatures(features).forEach((feature) => {
      this.enabledPromptFeatures.add(feature)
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

  private shouldRequestReminder(): boolean {
    if (this.editVersion === 0) {
      return false
    }

    if (this.reminderIssuedForVersion === this.editVersion) {
      return false
    }

    return (
      this.editVersion > this.lastInspectionVersion ||
      this.editVersion > this.lastVerificationVersion
    )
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

  private formatVerificationStatus(status: WorkspaceVerificationStatus): string {
    return this.verificationHelper.formatVerificationStatus(status)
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

interface CodingSessionMemoryCandidate {
  changedPaths: string[]
  inspectedAfterLatestEdit: boolean
  verifiedAfterLatestEdit: boolean
  verificationStatus: WorkspaceVerificationStatus | null
  verificationNotes: string[]
}

export type { CodingSessionMemoryCandidate }
export { CodingSessionTracker }
