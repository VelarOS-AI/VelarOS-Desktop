import { AppError } from '@velaros/core/error'
import type {
  AutoVerificationMode,
  StreamToolCallPayload,
  StreamToolResultPayload,
  ToolCategoryId,
  WorkspaceVerificationGoal,
  WorkspaceVerificationRunResult,
} from '@velaros/core/types'
import { hasVerificationRelevantModifiedPaths } from './paths'
import {
  renderAutomaticVerificationErrorReminder,
  renderFailedVerificationReminder,
  renderVerificationPermissionReminder,
  renderVerificationReminder,
} from '../reminders/renderers'
import type {
  CodingSessionSnapshot,
  ReminderCapabilityResolver,
  RuntimeReminderConsumeResult,
  RuntimeReminderInput,
} from '../reminders'

interface AutoVerificationCodingSession {
  getSnapshot: () => CodingSessionSnapshot
  getReminderScheduler?: () => {
    consume: (
      trigger: 'finishing' | 'post-tool' | 'verification-failed',
      input: RuntimeReminderInput
    ) => RuntimeReminderConsumeResult | null
  }
  buildReminderInput: (options?: {
    autoVerificationMode?: AutoVerificationMode
  }) => RuntimeReminderInput
  finalizeReminderConsumeResult: (result: RuntimeReminderConsumeResult | null) => void
  recordVerificationReminderIssued?: () => void
  hasToolCategoryAccess: (category: ToolCategoryId) => boolean
  recordVerificationPlanResult: (result: WorkspaceVerificationRunResult) => void
  recordVerificationFailure: (
    command: string,
    status: 'failed' | 'timed-out',
    issues: string[]
  ) => void
}

interface AutoVerificationToolContext {
  codingSession: AutoVerificationCodingSession
  workspace: {
    runVerificationPlan: (options: {
      changedPaths: string[]
      goal: WorkspaceVerificationGoal
    }) => Promise<WorkspaceVerificationRunResult>
  }
  listTools: (
    scope?: 'all'
  ) => Array<{
    name: string
    categoryId?: ToolCategoryId | null
  }>
}

interface AutoVerificationEvents {
  emitToolStart: (payload: StreamToolCallPayload) => void
  emitToolDone: (payload: StreamToolResultPayload) => void
}

/**
 * 当前可见工具名解析器：只读取调用方暴露的工具列表。
 * 包本身不持有 main 的 ToolCollections，避免 runtime 反向依赖应用装配层。
 */
function buildCapabilityResolver(toolContext: AutoVerificationToolContext): ReminderCapabilityResolver {
  return (category: ToolCategoryId) => {
    return toolContext
      .listTools('all')
      .filter((tool) => tool.categoryId === category)
      .map((tool) => tool.name)
  }
}

const AUTO_VERIFY_TOOL_NAME = 'auto_verify'

/**
 * 自动验证 (Auto-Verification) 模块说明
 *
 * 该模块基于 `AutoVerificationMode` + `CodingSessionSnapshot` 决定在 turn 收尾时如何处理验证：
 *  - off：完全不参与；
 *  - remind：仅在“有相关编辑但还没发过 reminder”时插入一条 verification reminder，
 *    引导模型自行调用 run_command / run_verification_plan；
 *  - quick / standard：尝试自动调用内置 auto_verify 工具运行验证脚本，并把结果作为
 *    followupMessage 注入下一轮，让模型基于结果决定下一步。
 *
 * 用 `hasVerificationRelevantModifiedPaths` 过滤掉只改了非代码资产（如 .png、随机文本）的场景，
 * 避免对非验证相关编辑插入噪声 reminder。
 *
 * `shouldBlockOnVerificationState` 是 “顽固失败保护”：一旦上一轮 auto_verify 报错，
 * 在用户继续指示前不会再自动跑一次同样的验证（活跃失败由 CodingSessionTracker 维护）。
 */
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
  toolContext: AutoVerificationToolContext
  turn?: number
  events?: AutoVerificationEvents
}): Promise<AutoVerificationGateResult> {
  const snapshot = args.toolContext.codingSession.getSnapshot()
  const capabilityToolNames = buildCapabilityResolver(args.toolContext)
  const sched = args.toolContext.codingSession.getReminderScheduler?.()

  const finishWithScheduler = (
    mode: AutoVerificationMode
  ): AutoVerificationGateResult | null => {
    if (!sched) {
      return null
    }
    const input = args.toolContext.codingSession.buildReminderInput({
      autoVerificationMode: mode,
    })
    const out = sched.consume('finishing', input)
    args.toolContext.codingSession.finalizeReminderConsumeResult(out)
    if (!out) {
      return null
    }
    return {
      followupMessage: out.text,
      result: null,
    }
  }

  if (shouldBlockOnVerificationState(args.mode, snapshot)) {
    const fromScheduler = finishWithScheduler(args.mode)
    if (fromScheduler) {
      return {
        followupMessage: await augmentReminderWithDevEnvironment(
          fromScheduler.followupMessage ?? '',
          args.toolContext
        ),
        result: null,
      }
    }
    return {
      followupMessage: await augmentReminderWithDevEnvironment(
        renderFailedVerificationReminder({ snapshot, capabilityToolNames }),
        args.toolContext
      ),
      result: null,
    }
  }

  if (shouldRequestVerificationReminder(args.mode, snapshot)) {
    const fromScheduler = finishWithScheduler(args.mode)
    if (fromScheduler) {
      return {
        followupMessage: await augmentReminderWithDevEnvironment(
          fromScheduler.followupMessage ?? '',
          args.toolContext
        ),
        result: null,
      }
    }
    args.toolContext.codingSession.recordVerificationReminderIssued?.()
    return {
      followupMessage: await augmentReminderWithDevEnvironment(
        renderVerificationReminder({ snapshot, capabilityToolNames }),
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
        renderVerificationPermissionReminder({ snapshot }),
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
    if (nextSnapshot.activeVerificationFailure) {
      const fromSched = finishWithScheduler(args.mode)
      if (fromSched?.followupMessage) {
        return {
          followupMessage: await augmentReminderWithDevEnvironment(
            fromSched.followupMessage,
            args.toolContext
          ),
          result,
        }
      }
      return {
        followupMessage: await augmentReminderWithDevEnvironment(
          renderFailedVerificationReminder({
            snapshot: nextSnapshot,
            capabilityToolNames,
          }),
          args.toolContext
        ),
        result,
      }
    }

    return {
      followupMessage: null,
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
        renderAutomaticVerificationErrorReminder({
          snapshot: args.toolContext.codingSession.getSnapshot(),
          errorMessage: appError.message,
        }),
        args.toolContext
      ),
      result: null,
    }
  }
}

export async function buildPostToolCodingReminder(
  toolContext: AutoVerificationToolContext
): Promise<string | null> {
  const sched = toolContext.codingSession.getReminderScheduler?.()
  if (!sched) {
    return null
  }

  const out = sched.consume('finishing', toolContext.codingSession.buildReminderInput())
  toolContext.codingSession.finalizeReminderConsumeResult(out)
  if (!out) {
    return null
  }

  return augmentReminderWithDevEnvironment(out.text, toolContext)
}

/**
 * 工具调用完成后立即检查的紧急提醒：仅包含验证失败通知。
 * postEditReminder 不在此处触发——它属于收尾阶段（模型无工具调用时）才注入。
 * 用于 QueryLoop 的 hasToolUse 分支，避免每次 edit 都触发一轮收尾提醒。
 */
export async function buildUrgentPostToolCodingReminder(
  toolContext: AutoVerificationToolContext
): Promise<string | null> {
  const sched = toolContext.codingSession.getReminderScheduler?.()
  if (!sched) {
    return null
  }

  const out = sched.consume('post-tool', toolContext.codingSession.buildReminderInput())
  toolContext.codingSession.finalizeReminderConsumeResult(out)
  if (!out) {
    return null
  }

  return augmentReminderWithDevEnvironment(out.text, toolContext)
}

// augmentReminderWithDevEnvironment 已禁用自动追加。
// 环境摘要改为按需拉取：模型主动调用 summarize_current_dev_environment 获取。
// reminder 只包含直接相关的操作提示，不再附加环境状态块。
function augmentReminderWithDevEnvironment(
  baseMessage: string,
  _toolContext: AutoVerificationToolContext
): Promise<string> {
  return Promise.resolve(baseMessage)
}

export type {
  AutoVerificationCodingSession,
  AutoVerificationEvents,
  AutoVerificationToolContext,
}
