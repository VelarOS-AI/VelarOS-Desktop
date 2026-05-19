import { AppError } from '@velaros/core/error'
import type {
  AutoVerificationMode,
  StreamToolCallPayload,
  StreamToolResultPayload,
  ToolCategoryId,
  WorkspaceVerificationGoal,
  WorkspaceVerificationRunResult,
} from '@velaros/core/types'

import type {
  CodingSessionSnapshot,
  ReminderCapabilityResolver,
  RuntimeReminderConsumeResult,
  RuntimeReminderInput,
} from '../reminders'
import { shouldSuppressRuntimeReminder } from '../reminders/policy'
import {
  renderAutomaticVerificationErrorReminder,
  renderFailedVerificationReminder,
  renderVerificationPermissionReminder,
  renderVerificationReminder,
} from '../reminders/renderers'

import { hasVerificationRelevantModifiedPaths } from './paths'

interface AutoVerificationCodingSession {
  getSnapshot: () => CodingSessionSnapshot
  getReminderScheduler?: () => {
    consume: (
      trigger: 'finishing' | 'post-tool' | 'verification-failed',
      input: RuntimeReminderInput
    ) => Nullable<RuntimeReminderConsumeResult>
  }
  buildReminderInput?: (options?: {
    autoVerificationMode?: AutoVerificationMode
  }) => RuntimeReminderInput
  finalizeReminderConsumeResult: (result: Nullable<RuntimeReminderConsumeResult>) => void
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
    runVerificationPlan: (
      options: {
        changedPaths: string[]
        goal: WorkspaceVerificationGoal
      },
      // 让 verification 计划在用户取消后能在命令之间提前退出。
      // 当前 CommandRunner 不支持 mid-flight kill，进程在跑的命令仍会跑完，
      // 但后续命令会被跳过；详见 docs/modules/agent-runtime.md。
      abortSignal?: AbortSignal
    ) => Promise<WorkspaceVerificationRunResult>
  }
  // 父执行的取消信号；若不传则 verification gate 不参与 abort 推进。
  abortSignal?: AbortSignal
  listTools: (
    scope?: 'all'
  ) => Array<{
    name: string
    categoryId?: LooseOptional<ToolCategoryId>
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
  return (category: ToolCategoryId) => toolContext
      .listTools('all')
      .filter((tool) => tool.categoryId === category)
      .map((tool) => tool.name)
}

const AUTO_VERIFY_TOOL_NAME = 'auto_verify'

function buildAutoVerificationReminderInput(
  toolContext: AutoVerificationToolContext,
  mode: AutoVerificationMode,
  capabilityToolNames: ReminderCapabilityResolver
): RuntimeReminderInput {
  const input = toolContext.codingSession.buildReminderInput?.({
    autoVerificationMode: mode,
  })
  if (input) {
    return input
  }

  return {
    toolContext,
    snapshot: toolContext.codingSession.getSnapshot(),
    editVersion: 0,
    autoVerificationMode: mode,
    capabilityToolNames,
  }
}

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
  followupMessage: Nullable<string>
  result: Nullable<WorkspaceVerificationRunResult>
}

export function resolveAutoVerificationGoal(
  mode: AutoVerificationMode
): Nullable<WorkspaceVerificationGoal> {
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

  const buildInput = (mode: AutoVerificationMode): RuntimeReminderInput =>
    buildAutoVerificationReminderInput(args.toolContext, mode, capabilityToolNames)

  const finishWithScheduler = (
    mode: AutoVerificationMode
  ): Nullable<AutoVerificationGateResult> => {
    const input = buildInput(mode)
    if (shouldSuppressRuntimeReminder(input)) {
      return null
    }

    if (!sched) {
      return null
    }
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
    if (shouldSuppressRuntimeReminder(buildInput(args.mode))) {
      return {
        followupMessage: null,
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
    if (shouldSuppressRuntimeReminder(buildInput(args.mode))) {
      return {
        followupMessage: null,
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

    if (shouldSuppressRuntimeReminder(buildInput(args.mode))) {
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

  // 入口 abort 短路：用户在本轮模型停下来后立刻取消时，跳过整个 verification plan，
  // 避免触发新的 shell 命令。已经在跑的工具调用由 ToolExecutor 的 abort 流程处理。
  if (args.toolContext.abortSignal?.aborted) {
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
    const result = await args.toolContext.workspace.runVerificationPlan(
      {
        changedPaths: snapshot.modifiedPaths,
        goal,
      },
      args.toolContext.abortSignal
    )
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
      if (shouldSuppressRuntimeReminder(buildInput(args.mode))) {
        return {
          followupMessage: null,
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

    if (shouldSuppressRuntimeReminder(buildInput(args.mode))) {
      return {
        followupMessage: null,
        result: null,
      }
    }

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

/**
 * Loop 各阶段统一的 reminder 入口。
 *
 * 调用方说明 turnPhase 即可，scheduler 通道 / scope 解析 / dev-env 增强等内部细节由这里集中处理。
 * 新增提醒类别时只需要在 producers 里挂上 trigger 并在这里把 phase 映射到对应 trigger，
 * 不必再在 SoloLoop / QueryLoop / AutoVerification 各自的调用点散落复制相同的 6 行胶水代码。
 */
/**
 * 内部 reminder 触发器实际消费实现。trigger 与 reminders/producers.ts 中的 RuntimeReminderTrigger 对齐。
 *
 * autoVerificationMode 必须传：'remind' 模式下 verification-remind producer 与 postEditFinishing 的让位逻辑
 * 都依赖此值；缺省会让 producers.ts 中的相关分支永远命不中，导致 remind 模式提醒退化成普通 postEdit。
 */
async function pickLoopReminder(
  toolContext: AutoVerificationToolContext,
  trigger: 'finishing' | 'post-tool',
  options: { autoVerificationMode: AutoVerificationMode }
): Promise<Nullable<string>> {
  const capabilityToolNames = buildCapabilityResolver(toolContext)
  const input = buildAutoVerificationReminderInput(
    toolContext,
    options.autoVerificationMode,
    capabilityToolNames
  )
  if (shouldSuppressRuntimeReminder(input)) {
    return null
  }

  const sched = toolContext.codingSession.getReminderScheduler?.()
  if (!sched) {
    return null
  }

  const out = sched.consume(trigger, input)
  toolContext.codingSession.finalizeReminderConsumeResult(out)
  if (!out) {
    return null
  }

  return augmentReminderWithDevEnvironment(out.text, toolContext)
}

/**
 * Loop reminder 单一调度入口。
 *
 * 设计意图：让 SoloLoop / QueryLoop 在每个 turn 结尾不需要分别 `if (hasToolUse) buildXxx() else buildYyy()`，
 * 只要把当前 mode + phase + autoVerificationMode 报上来，就能拿到这一刻应该 push 进 history 的全部 user-message。
 *
 * 路由矩阵（行为层面与原先散落写法一致）：
 *
 * | mode      | phase        | 注入                                                |
 * |-----------|--------------|----------------------------------------------------|
 * | solo      | after-tool   | 无（solo 由 auto-verification gate 处理验证失败）     |
 * | solo      | finishing    | finishing reminder（postEdit / verification-remind） |
 * | sub-agent | after-tool   | urgent post-tool reminder（仅验证失败通知）          |
 * | sub-agent | finishing    | finishing reminder（postEdit / verification-remind） |
 *
 * 新增 reminder 类别 → 在 producers 加 trigger，再在这里把 phase 映射到 trigger，
 * 不必再去翻 SoloLoop / QueryLoop 的控制流。
 *
 * autoVerificationMode 是必填项；不传会让 'remind' 模式下专属的 verification-remind 提醒全部静默命不中。
 */
type LoopReminderMode = 'solo' | 'sub-agent'
type LoopReminderPhase = 'after-tool' | 'finishing'

interface TickLoopRemindersArgs {
  mode: LoopReminderMode
  phase: LoopReminderPhase
  toolContext: AutoVerificationToolContext
  /** 当前 systemConfig.autoVerificationMode 的快照，决定 'remind' 模式下提醒分支是否命中。 */
  autoVerificationMode: AutoVerificationMode
}

async function tickLoopReminders(args: TickLoopRemindersArgs): Promise<string[]> {
  if (args.phase === 'finishing') {
    const finishing = await pickLoopReminder(args.toolContext, 'finishing', {
      autoVerificationMode: args.autoVerificationMode,
    })
    return finishing ? [finishing] : []
  }

  // after-tool：solo 走 auto-verification gate，不在这里注入；
  // sub-agent 没有 gate，所以单独检查紧急（验证失败）提醒。
  if (args.mode === 'sub-agent') {
    const urgent = await pickLoopReminder(args.toolContext, 'post-tool', {
      autoVerificationMode: args.autoVerificationMode,
    })
    return urgent ? [urgent] : []
  }

  return []
}

export { pickLoopReminder, tickLoopReminders }
export type { LoopReminderMode, LoopReminderPhase, TickLoopRemindersArgs }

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
