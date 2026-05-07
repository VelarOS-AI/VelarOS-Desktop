import { AppError } from '@shared/error'
import type {
  AutoVerificationMode,
  SystemDevEnvironmentSummary,
  WorkspaceVerificationGoal,
  WorkspaceVerificationRunResult,
} from '@shared/types'
import type { CodingSessionSnapshot, ToolContext } from '../../tools/ToolTypes'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import { hasVerificationRelevantModifiedPaths } from './CodingVerificationPathHelper'

const AUTO_VERIFY_TOOL_NAME = 'auto_verify'
const DEV_ENVIRONMENT_REMINDER_CACHE_TTL_MS = 15_000

interface CachedDevEnvironmentReminder {
  expiresAt: number
  summary: SystemDevEnvironmentSummary | null
}

const devEnvironmentReminderCache = new Map<string, CachedDevEnvironmentReminder>()

export interface AutoVerificationGateResult {
  followupMessage: string | null
  result: WorkspaceVerificationRunResult | null
}

export function resolveAutoVerificationGoal(
  mode: AutoVerificationMode
): WorkspaceVerificationGoal | null {
  switch (mode) {
    case 'quick':
      return 'quick'
    case 'standard':
      return 'standard'
    case 'off':
    case 'remind':
    default:
      return null
  }
}

export function shouldAutoRunVerification(
  mode: AutoVerificationMode,
  snapshot: CodingSessionSnapshot
): boolean {
  if (mode === 'off' || mode === 'remind') {
    return false
  }

  return (
    snapshot.hasWorkspaceEdits &&
    snapshot.needsVerificationCommand &&
    hasVerificationRelevantModifiedPaths(snapshot.modifiedPaths)
  )
}

export function shouldBlockOnVerificationState(
  mode: AutoVerificationMode,
  snapshot: CodingSessionSnapshot
): boolean {
  if (mode === 'off') {
    return false
  }

  return (
    !!snapshot.activeVerificationFailure &&
    hasVerificationRelevantModifiedPaths(snapshot.modifiedPaths)
  )
}

export function shouldRequestVerificationReminder(
  mode: AutoVerificationMode,
  snapshot: CodingSessionSnapshot
): boolean {
  return (
    mode === 'remind' &&
    snapshot.hasWorkspaceEdits &&
    snapshot.needsVerificationCommand &&
    hasVerificationRelevantModifiedPaths(snapshot.modifiedPaths) &&
    !snapshot.verificationReminderIssuedForCurrentEdits
  )
}

export async function runAutomaticVerification(args: {
  mode: AutoVerificationMode
  toolContext: ToolContext
  turn?: number
  events?: ExecutionEventBus
}): Promise<AutoVerificationGateResult> {
  const snapshot = args.toolContext.codingSession.getSnapshot()

  if (shouldBlockOnVerificationState(args.mode, snapshot)) {
    return {
      followupMessage: await augmentReminderWithDevEnvironment(
        buildFailedVerificationFollowup(snapshot),
        args.toolContext
      ),
      result: null,
    }
  }

  if (shouldRequestVerificationReminder(args.mode, snapshot)) {
    args.toolContext.codingSession.recordVerificationReminderIssued?.()
    return {
      followupMessage: await augmentReminderWithDevEnvironment(
        buildVerificationReminder(snapshot),
        args.toolContext
      ),
      result: null,
    }
  }

  if (!shouldAutoRunVerification(args.mode, snapshot)) {
    return {
      followupMessage: null,
      result: null,
    }
  }

  if (!args.toolContext.codingSession.hasToolCategoryAccess('workspace-execute')) {
    if (snapshot.verificationReminderIssuedForCurrentEdits) {
      return {
        followupMessage: null,
        result: null,
      }
    }

    args.toolContext.codingSession.recordVerificationReminderIssued?.()
    return {
      followupMessage: await augmentReminderWithDevEnvironment(
        buildVerificationPermissionReminder(snapshot),
        args.toolContext
      ),
      result: null,
    }
  }

  const goal = resolveAutoVerificationGoal(args.mode)
  if (!goal) {
    return {
      followupMessage: null,
      result: null,
    }
  }

  const toolCallId = `auto-verify-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  args.events?.emitToolStart({
    toolCallId,
    toolName: AUTO_VERIFY_TOOL_NAME,
    args: {
      goal,
      changedPaths: snapshot.modifiedPaths,
    },
  })

  try {
    const result = await args.toolContext.workspace.runVerificationPlan({
      changedPaths: snapshot.modifiedPaths,
      goal,
    })
    args.toolContext.codingSession.recordVerificationPlanResult(result)
    args.events?.emitToolDone({
      toolCallId,
      result,
    })

    const nextSnapshot = args.toolContext.codingSession.getSnapshot()
    return {
      followupMessage: nextSnapshot.activeVerificationFailure
        ? await augmentReminderWithDevEnvironment(
            buildFailedVerificationFollowup(nextSnapshot),
            args.toolContext
          )
        : null,
      result,
    }
  } catch (error) {
    const appError = AppError.from(error)
    args.toolContext.codingSession.recordVerificationFailure(AUTO_VERIFY_TOOL_NAME, 'failed', [
      appError.message,
    ])
    args.events?.emitToolDone({
      toolCallId,
      result: null,
      error: appError.message,
    })

    return {
      followupMessage: await augmentReminderWithDevEnvironment(
        buildAutomaticVerificationErrorFollowup(
          args.toolContext.codingSession.getSnapshot(),
          appError.message
        ),
        args.toolContext
      ),
      result: null,
    }
  }
}

export async function buildPostToolCodingReminder(
  toolContext: ToolContext
): Promise<string | null> {
  const failedVerificationReminder =
    toolContext.codingSession.consumeFailedVerificationReminderMessage()
  if (failedVerificationReminder) {
    return augmentReminderWithDevEnvironment(failedVerificationReminder, toolContext)
  }

  const postEditReminder = toolContext.codingSession.consumePostEditReminderMessage()
  if (!postEditReminder) {
    return null
  }

  return augmentReminderWithDevEnvironment(postEditReminder, toolContext)
}

function buildVerificationReminder(snapshot: CodingSessionSnapshot): string {
  const changedFiles = snapshot.modifiedPaths.slice(0, 5)

  return [
    '当前任务已经进入收尾检查：你修改了工作区文件，但还没有运行最终验证。',
    changedFiles.length ? `已变更文件：${changedFiles.join(', ')}` : null,
    '现在请先确认 diff/变更文件，再运行一次合适的最终验证步骤，例如测试、类型检查、lint 或构建。',
    '如果没有适用且有意义的验证，请先检查改动，并明确说明为什么跳过验证。',
  ]
    .filter((line): line is string => !!line)
    .join('\n')
}

function buildVerificationPermissionReminder(snapshot: CodingSessionSnapshot): string {
  const changedFiles = snapshot.modifiedPaths.slice(0, 5)

  return [
    '自动验证未能运行，因为当前角色暂时没有工作区执行能力。',
    changedFiles.length ? `已变更文件：${changedFiles.join(', ')}` : null,
    '请检查这些改动，并明确说明本轮为什么无法执行验证。',
  ]
    .filter((line): line is string => !!line)
    .join('\n')
}

function buildFailedVerificationFollowup(snapshot: CodingSessionSnapshot): string {
  const failure = snapshot.activeVerificationFailure
  const changedFiles = snapshot.modifiedPaths.slice(0, 5)

  if (!failure) {
    return buildVerificationReminder(snapshot)
  }

  return [
    '你修改后的最近一次验证没有通过。',
    `失败命令：${failure.command}`,
    `状态：${formatVerificationStatus(failure.status)}`,
    changedFiles.length ? `已变更文件：${changedFiles.join(', ')}` : null,
    ...failure.issues.slice(0, 3).map((issue) => `问题：${issue}`),
    '请检查失败原因；如果它与本次改动相关，就修复后重新运行验证，再结束任务。',
  ]
    .filter((line): line is string => !!line)
    .join('\n')
}

function buildAutomaticVerificationErrorFollowup(
  snapshot: CodingSessionSnapshot,
  message: string
): string {
  const changedFiles = snapshot.modifiedPaths.slice(0, 5)

  return [
    '自动验证未能成功完成。',
    `错误：${message}`,
    changedFiles.length ? `已变更文件：${changedFiles.join(', ')}` : null,
    '请检查当前项目状态；如果可以，运行一次聚焦验证命令，或者明确说明为什么当前无法验证。',
  ]
    .filter((line): line is string => !!line)
    .join('\n')
}

async function augmentReminderWithDevEnvironment(
  baseMessage: string,
  toolContext: ToolContext
): Promise<string> {
  const summary = await getCachedDevEnvironmentSummary(toolContext)
  const extraContext = summary ? buildDevEnvironmentReminderBlock(summary) : null
  if (!extraContext) {
    return baseMessage
  }

  return [baseMessage, extraContext].join('\n\n')
}

async function getCachedDevEnvironmentSummary(
  toolContext: ToolContext
): Promise<SystemDevEnvironmentSummary | null> {
  const overview = toolContext.system.getOverview()
  const activeRootEntry = overview.workspaceRoots.find((entry) => entry.active) ?? null
  const activeUserRoot = activeRootEntry?.source === 'user' ? activeRootEntry.path : null
  const cacheKey = `${toolContext.sessionId}::${activeUserRoot ?? 'none'}`
  const cached = devEnvironmentReminderCache.get(cacheKey)

  if (cached && cached.expiresAt > Date.now()) {
    return cached.summary
  }

  try {
    const summary = await toolContext.system.summarizeCurrentDevEnvironment({
      rootPaths: activeUserRoot ? [activeUserRoot] : undefined,
      maxDepth: activeUserRoot ? 3 : undefined,
      limit: 12,
      logLimit: 2,
      processLimit: 2,
      portLimit: 6,
    })

    devEnvironmentReminderCache.set(cacheKey, {
      expiresAt: Date.now() + DEV_ENVIRONMENT_REMINDER_CACHE_TTL_MS,
      summary,
    })

    return summary
  } catch {
    devEnvironmentReminderCache.set(cacheKey, {
      expiresAt: Date.now() + DEV_ENVIRONMENT_REMINDER_CACHE_TTL_MS,
      summary: null,
    })

    return null
  }
}

function buildDevEnvironmentReminderBlock(summary: SystemDevEnvironmentSummary): string | null {
  const lines: string[] = ['当前开发环境线索：']
  const activeProject = summary.activeProject.project
  const projectContext = summary.projectContext

  if (activeProject) {
    lines.push(`- 可能的活跃项目：${activeProject.name}`)
  }

  if (projectContext?.recentFailedCommandRuns.length) {
    const latestFailedRun = projectContext.recentFailedCommandRuns[0]
    lines.push(`- 最近失败命令：${latestFailedRun.command}`)
  }

  if (projectContext?.runningTasks.length) {
    lines.push(
      `- 正在运行的后台任务：${projectContext.runningTasks
        .slice(0, 2)
        .map((task) => `${task.command} (#${task.pid})`)
        .join(' | ')}`
    )
  }

  if (projectContext?.openPorts.length) {
    lines.push(
      `- 已打开端口：${projectContext.openPorts
        .slice(0, 5)
        .map((port) => String(port.port))
        .join(', ')}`
    )
  }

  const latestErrorLog = summary.recentLogs.find((entry) => entry.level === 'error')
  if (latestErrorLog) {
    lines.push(
      `- 最近错误日志：${latestErrorLog.summary} -> ${latestErrorLog.excerpt
        .replace(/\s+/g, ' ')
        .truncate(120)}`
    )
  }

  if (summary.risks.length) {
    lines.push(`- 运行时风险：${summary.risks[0]}`)
  }

  if (summary.suggestedNextStep) {
    lines.push(`- 建议下一步：${summary.suggestedNextStep}`)
  }

  if (lines.length === 1) {
    return null
  }

  lines.push(
    '- 如果这些线索与当前任务相关，请在结束前使用 `get_project_context`、`read_recent_logs`、`list_background_tasks` 或 `list_open_ports` 进一步检查。'
  )

  return lines.join('\n')
}

function formatVerificationStatus(status: 'failed' | 'timed-out'): string {
  switch (status) {
    case 'failed':
      return '失败'
    case 'timed-out':
      return '超时'
    default:
      return status
  }
}
