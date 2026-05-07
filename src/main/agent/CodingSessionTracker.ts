import type {
  CodingVerificationFailure,
  CodingSessionSnapshot,
  ToolCodingSessionApi,
} from '../tools/ToolTypes'
import type {
  WorkspaceCommandResult,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@shared/types'
import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import { DefaultEnabledToolCategories } from '../tools/ToolCatalog'
import {
  getPromptFeaturesForToolCategories,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
} from '../tools/utils/PromptFeatureToolAccess'
import { ToolCategoryToolNames } from '../tools/ToolCollections'
import { hasVerificationRelevantModifiedPaths } from './utils/CodingVerificationPathHelper'

const EDIT_TOOLS = new Set(ToolCategoryToolNames['workspace-edit'])
const OFFICE_TOOLS = new Set(ToolCategoryToolNames.office)
const INSPECTION_TOOLS = new Set(ToolCategoryToolNames['workspace-inspect'])
const VERIFICATION_TOOLS = new Set(ToolCategoryToolNames['workspace-execute'])
const IDEMPOTENT_TOOL_CALLS = new Set(['enable_tool_categories', 'update_plan'])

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

function buildIdempotentToolCallFingerprint(
  toolName: string,
  args: Record<string, unknown>
): string | null {
  if (!IDEMPOTENT_TOOL_CALLS.has(toolName)) {
    return null
  }

  if (toolName === 'enable_tool_categories') {
    return JSON.stringify({
      categories: readStringArray(args.categories).sort(),
      promptFeatures: readStringArray(args.promptFeatures).sort(),
    })
  }

  if (toolName === 'update_plan') {
    return JSON.stringify(normalizeToolCallFingerprintValue(args.plan ?? args))
  }

  return JSON.stringify(normalizeToolCallFingerprintValue(args))
}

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
  private readonly lastIdempotentToolCallFingerprints = new Map<string, string>()

  constructor(
    initialCategories: ToolCategoryId[] = DefaultEnabledToolCategories,
    initialPromptFeatures: ChatPromptFeatureId[] = []
  ) {
    this.enabledToolCategories = new Set<ToolCategoryId>(initialCategories)
    this.enabledPromptFeatures = new Set<ChatPromptFeatureId>(
      normalizePromptFeatures(initialPromptFeatures)
    )
  }

  recordToolResult(toolName: string, result: unknown): void {
    if (this.isSkippedOrUnchangedResult(result)) {
      return
    }

    if (this.isNonCodingArtifactEdit(toolName, result)) {
      return
    }

    if (EDIT_TOOLS.has(toolName)) {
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
    this.recordIdempotentToolCall(toolName, args)

    const fingerprint = this.buildVerificationToolFingerprint(toolName, args)
    if (!fingerprint || !this.isPassedVerificationResult(toolName, result)) {
      return
    }

    this.getPassedVerificationFingerprintsForCurrentVersion().add(fingerprint)
  }

  getRedundantToolCallMessage(toolName: string, args: Record<string, unknown>): string | null {
    const redundantPromptFeatureMessage = this.getRedundantPromptFeatureMessage(toolName, args)
    if (redundantPromptFeatureMessage) {
      return redundantPromptFeatureMessage
    }

    const repeatedIdempotentMessage = this.getRepeatedIdempotentToolCallMessage(toolName, args)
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

  private recordIdempotentToolCall(toolName: string, args: Record<string, unknown>): void {
    const fingerprint = buildIdempotentToolCallFingerprint(toolName, args)
    if (!fingerprint) {
      return
    }

    this.lastIdempotentToolCallFingerprints.set(toolName, fingerprint)
  }

  private getRepeatedIdempotentToolCallMessage(
    toolName: string,
    args: Record<string, unknown>
  ): string | null {
    const fingerprint = buildIdempotentToolCallFingerprint(toolName, args)
    if (!fingerprint || this.lastIdempotentToolCallFingerprints.get(toolName) !== fingerprint) {
      return null
    }

    if (toolName === 'update_plan') {
      return [
        '已拦截重复计划更新：当前计划内容与刚才完全相同。',
        '不要继续重复 update_plan；请直接调用实际执行工具推进任务，或在无法推进时说明阻塞点并询问用户。',
      ].join('\n')
    }

    return [
      '已拦截重复能力加载：相同的插件或工具分类刚才已经处理过。',
      '不要继续重复 enable_tool_categories；若能力已开放，请直接调用对应具体工具。',
    ].join('\n')
  }

  private getRedundantPromptFeatureMessage(
    toolName: string,
    args: Record<string, unknown>
  ): string | null {
    if (toolName !== 'enable_tool_categories') {
      return null
    }

    const requestedPromptFeatures = normalizePromptFeatures(
      readStringArray(args.promptFeatures) as ChatPromptFeatureId[]
    )
    const requestedCategories = [
      ...new Set([
        ...(readStringArray(args.categories) as ToolCategoryId[]),
        ...getToolCategoriesForPromptFeatures(requestedPromptFeatures),
      ]),
    ]
    const requestedCategoryPromptFeatures = requestedPromptFeatures.length
      ? []
      : getPromptFeaturesForToolCategories(requestedCategories)
    const requestedFeatures = normalizePromptFeatures([
      ...requestedPromptFeatures,
      ...requestedCategoryPromptFeatures,
    ])

    if (!requestedCategories.length && !requestedFeatures.length) {
      return null
    }

    const hasMissingCategory = requestedCategories.some(
      (categoryId) => !this.enabledToolCategories.has(categoryId)
    )
    const hasMissingFeature = requestedFeatures.some(
      (feature) => !this.enabledPromptFeatures.has(feature)
    )

    if (hasMissingCategory || hasMissingFeature) {
      return null
    }

    const requestsOfficeApproval =
      requestedCategories.includes('office') || requestedFeatures.some(isOfficePromptFeature)
    if (requestsOfficeApproval && !this.sessionApprovedToolCategories.has('office')) {
      return null
    }

    return [
      '请求的插件或工具分类已经启用，无需重复加载。',
      '请停止申请插件，直接调用已开放的具体工具继续执行；例如 Office Word 任务应调用 create_word_document。',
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

  private isSkippedOrUnchangedResult(result: unknown): boolean {
    if (!result || typeof result !== 'object') {
      return false
    }

    const record = result as { skipped?: unknown; changed?: unknown }
    return record.skipped === true || record.changed === false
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
    this.extractModifiedPaths(result).forEach((path) => {
      this.modifiedPaths.add(path)
    })
  }

  private extractModifiedPaths(result: unknown): string[] {
    if (!result || typeof result !== 'object') {
      return []
    }

    const paths: string[] = []
    for (const key of ['path', 'fromPath', 'toPath'] as const) {
      const value = (result as Record<string, unknown>)[key]
      if (typeof value === 'string' && value) {
        paths.push(value)
      }
    }

    const files = (result as { files?: unknown }).files
    if (Array.isArray(files)) {
      files.forEach((file) => {
        if (!file || typeof file !== 'object') {
          return
        }

        for (const key of ['path', 'fromPath', 'toPath'] as const) {
          const value = (file as Record<string, unknown>)[key]
          if (typeof value === 'string' && value) {
            paths.push(value)
          }
        }
      })
    }

    return [...new Set(paths)]
  }

  private isNonCodingArtifactEdit(toolName: string, result: unknown): boolean {
    if (OFFICE_TOOLS.has(toolName)) {
      return true
    }

    if (!EDIT_TOOLS.has(toolName)) {
      return false
    }

    const modifiedPaths = this.extractModifiedPaths(result)
    return modifiedPaths.length > 0 && !hasVerificationRelevantModifiedPaths(modifiedPaths)
  }

  private collectVerificationNotes(toolName: string, result: unknown): void {
    if (toolName === 'run_command') {
      this.collectRunCommandVerification(result)
      return
    }

    if (toolName === 'run_verification_plan') {
      this.collectVerificationPlanResult(result)
    }
  }

  private collectRunCommandVerification(result: unknown): void {
    const commandResult = this.asWorkspaceCommandResult(result)
    if (!commandResult) {
      return
    }

    this.latestVerificationStatus = commandResult.verification.status
    this.activeVerificationFailure = this.toActiveVerificationFailure(
      commandResult.command,
      commandResult.verification.status,
      commandResult.verification.issues
    )
    this.appendVerificationNote(
      `${commandResult.verification.kind}:${commandResult.verification.status} ${commandResult.command}`
    )
  }

  private collectVerificationPlanResult(result: unknown): void {
    const verificationRunResult = this.asWorkspaceVerificationRunResult(result)
    if (!verificationRunResult) {
      return
    }

    this.latestVerificationStatus = verificationRunResult.overallStatus
    this.activeVerificationFailure = this.getPlanFailure(verificationRunResult)
    for (const step of verificationRunResult.steps) {
      this.appendVerificationNote(
        `${step.suggestion.kind}:${step.result.verification.status} ${step.suggestion.command}`
      )
    }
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
    switch (status) {
      case 'passed':
        return '通过'
      case 'failed':
        return '失败'
      case 'timed-out':
        return '超时'
      case 'unknown':
        return '未知'
      default:
        return status
    }
  }

  private asWorkspaceCommandResult(result: unknown): WorkspaceCommandResult | null {
    if (!result || typeof result !== 'object') {
      return null
    }

    if (!('command' in result) || !('verification' in result)) {
      return null
    }

    return result as WorkspaceCommandResult
  }

  private asWorkspaceVerificationRunResult(result: unknown): WorkspaceVerificationRunResult | null {
    if (!result || typeof result !== 'object') {
      return null
    }

    if (!('overallStatus' in result) || !('steps' in result)) {
      return null
    }

    return result as WorkspaceVerificationRunResult
  }

  private toActiveVerificationFailure(
    command: string,
    status: WorkspaceVerificationStatus,
    issues: string[]
  ): CodingVerificationFailure | null {
    if (status !== 'failed' && status !== 'timed-out') {
      return null
    }

    return {
      command,
      status,
      issues: issues.slice(0, 5),
    }
  }

  private getPlanFailure(result: WorkspaceVerificationRunResult): CodingVerificationFailure | null {
    for (const step of result.steps) {
      const failure = this.toActiveVerificationFailure(
        step.suggestion.command,
        step.result.verification.status,
        step.result.verification.issues
      )
      if (failure) {
        return failure
      }
    }

    return null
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
    if (toolName === 'run_command') {
      const command = args.command
      if (typeof command !== 'string' || !this.isVerificationCommand(command)) {
        return null
      }

      return `run_command:${this.normalizeVerificationCommand(command)}`
    }

    if (toolName === 'run_verification_plan') {
      return `run_verification_plan:${this.stringifyStable({
        changedPaths: this.normalizeChangedPathArgs(args.changedPaths),
        goal: typeof args.goal === 'string' ? args.goal : 'standard',
        maxCommands: typeof args.maxCommands === 'number' ? args.maxCommands : null,
        stopOnFailure: args.stopOnFailure !== false,
      })}`
    }

    return null
  }

  private isPassedVerificationResult(toolName: string, result: unknown): boolean {
    if (toolName === 'run_command') {
      const commandResult = this.asWorkspaceCommandResult(result)
      return !!commandResult && commandResult.verification.status === 'passed'
    }

    if (toolName === 'run_verification_plan') {
      const verificationRun = this.asWorkspaceVerificationRunResult(result)
      return !!verificationRun && verificationRun.overallStatus === 'passed'
    }

    return false
  }

  private isVerificationCommand(command: string): boolean {
    const normalized = command.toLowerCase()
    return /\b(typecheck|tsc|vue-tsc|lint|eslint|biome|test|vitest|jest|mocha|playwright|cypress|build|check)\b/.test(
      normalized
    )
  }

  private normalizeVerificationCommand(command: string): string {
    return command
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\s*2>\s*&1\s*/g, ' ')
      .replace(/\s*\|\s*head(?:\s+-n)?\s+-?\d+\s*$/i, '')
      .replace(/\s*\|\s*tail(?:\s+-n)?\s+-?\d+\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  }

  private normalizeChangedPathArgs(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return []
    }

    return value
      .filter((path): path is string => typeof path === 'string' && !!path.trim())
      .map((path) => platformCompatibility.toPortablePathText(path).trim())
      .sort((left, right) => left.localeCompare(right, 'en'))
  }

  private stringifyStable(value: Record<string, unknown>): string {
    return JSON.stringify(
      Object.keys(value)
        .sort((left, right) => left.localeCompare(right, 'en'))
        .reduce<Record<string, unknown>>((accumulator, key) => {
          accumulator[key] = value[key]
          return accumulator
        }, {})
    )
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
