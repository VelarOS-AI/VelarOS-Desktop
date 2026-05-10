import { AppError } from '@shared/error'
import type {
  AutoVerificationMode,
  WorkspaceVerificationGoal,
  WorkspaceVerificationRunResult,
} from '@shared/types'
import type { CodingSessionSnapshot, ToolContext } from '../../tools/ToolTypes'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import { hasVerificationRelevantModifiedPaths } from './CodingVerificationPathHelper'

const AUTO_VERIFY_TOOL_NAME = 'auto_verify'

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

/**
 * 工具调用完成后立即检查的紧急提醒：仅包含验证失败通知。
 * postEditReminder 不在此处触发——它属于收尾阶段（模型无工具调用时）才注入。
 * 用于 AgentQueryLoop 的 hasToolUse 分支，避免每次 edit 都触发一轮收尾提醒。
 */
export async function buildUrgentPostToolCodingReminder(
  toolContext: ToolContext
): Promise<string | null> {
  const failedVerificationReminder =
    toolContext.codingSession.consumeFailedVerificationReminderMessage()
  if (!failedVerificationReminder) {
    return null
  }

  return augmentReminderWithDevEnvironment(failedVerificationReminder, toolContext)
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

// augmentReminderWithDevEnvironment 已禁用自动追加。
// 环境摘要改为按需拉取：模型主动调用 summarize_current_dev_environment 获取。
// reminder 只包含直接相关的操作提示，不再附加环境状态块。
function augmentReminderWithDevEnvironment(
  baseMessage: string,
  _toolContext: ToolContext
): Promise<string> {
  return Promise.resolve(baseMessage)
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
