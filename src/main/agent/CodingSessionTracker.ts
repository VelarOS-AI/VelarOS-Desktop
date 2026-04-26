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
import type { ToolCategoryId } from '@shared/types'
import { DefaultEnabledToolCategories } from '../tools/ToolCatalog'

const EDIT_TOOLS = new Set([
  'write_file',
  'delete_file',
  'move_file',
  'apply_patch',
  'replace_in_file',
])
const INSPECTION_TOOLS = new Set([
  'list_files',
  'find_files',
  'find_symbols',
  'list_exports',
  'find_imports',
  'get_project_info',
  'analyze_change_impact',
  'read_file',
  'suggest_verification',
  'read_files',
  'read_changed_files',
  'find_references',
  'find_importers',
  'search_in_files',
  'git_status',
  'list_changed_files',
  'git_diff',
])
const VERIFICATION_TOOLS = new Set([
  'run_command',
  'run_verification_plan',
])

class CodingSessionTracker implements ToolCodingSessionApi {
  private editVersion = 0
  private lastInspectionVersion = 0
  private lastVerificationVersion = 0
  private reminderIssuedForVersion = 0
  private verificationFailureReminderIssuedForVersion = 0
  private hasWorkspaceInspection = false
  private readonly modifiedPaths = new Set<string>()
  private readonly verificationNotes: string[] = []
  private latestVerificationStatus: WorkspaceVerificationStatus | null = null
  private activeVerificationFailure: CodingVerificationFailure | null = null
  private readonly enabledToolCategories: Set<ToolCategoryId>

  constructor(initialCategories: ToolCategoryId[] = DefaultEnabledToolCategories) {
    this.enabledToolCategories = new Set<ToolCategoryId>(initialCategories)
  }

  recordToolResult(toolName: string, result: unknown): void {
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
      `在结束前，请先使用 \`git_diff\`、\`list_changed_files\`、\`read_file\` 或 \`read_files\` 等工具检查改动结果。\n` +
      `当你需要理解这次修改的影响范围时，使用 \`analyze_change_impact\`。\n` +
      `如果你需要帮助挑选适合当前项目的验证命令，可使用 \`suggest_verification\`；如果想直接执行建议的验证步骤，可使用 \`run_verification_plan\`。\n` +
      `然后在条件允许时通过 \`run_command\` 运行一次聚焦验证，例如测试、类型检查、lint 或构建。\n` +
      `如果没有适用且有意义的验证，请在检查改动后明确说明。`
    )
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
    ].filter((line): line is string => !!line).join('\n')
  }

  getSnapshot(): CodingSessionSnapshot {
    return {
      modifiedPaths: Array.from(this.modifiedPaths),
      hasWorkspaceEdits: this.editVersion > 0,
      hasWorkspaceInspection: this.hasWorkspaceInspection,
      needsChangeInspection: this.editVersion > this.lastInspectionVersion,
      needsVerificationCommand: this.editVersion > this.lastVerificationVersion,
      reminderIssuedForCurrentEdits: this.reminderIssuedForVersion === this.editVersion,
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
      this.editVersion > this.lastInspectionVersion
      || this.editVersion > this.lastVerificationVersion
    )
  }

  private resetVerificationStateForEdits(): void {
    this.latestVerificationStatus = null
    this.activeVerificationFailure = null
  }

  private collectModifiedPaths(result: unknown): void {
    if (!result || typeof result !== 'object') {
      return
    }

    for (const key of ['path', 'fromPath', 'toPath'] as const) {
      const value = (result as Record<string, unknown>)[key]
      if (typeof value === 'string' && value) {
        this.modifiedPaths.add(value)
      }
    }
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
      commandResult.verification.issues,
    )
    this.appendVerificationNote(
      `${commandResult.verification.kind}:${commandResult.verification.status} ${commandResult.command}`,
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
        `${step.suggestion.kind}:${step.result.verification.status} ${step.suggestion.command}`,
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
    issues: string[],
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

  private getPlanFailure(
    result: WorkspaceVerificationRunResult,
  ): CodingVerificationFailure | null {
    for (const step of result.steps) {
      const failure = this.toActiveVerificationFailure(
        step.suggestion.command,
        step.result.verification.status,
        step.result.verification.issues,
      )
      if (failure) {
        return failure
      }
    }

    return null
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
