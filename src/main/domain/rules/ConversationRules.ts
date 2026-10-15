import type {
  ActiveContextArtifact,
  AppLocale,
  SerializedMessage,
  StreamStatePayload,
} from '@velaros/ipc/protocol'

import { isNotUndefined, isPresent } from '@velaros-ai/core'
import type { ActTurnTrace, GoalState } from '@velaros-ai/velaros/contracts'

import { userFacingError } from '../../../shared/UserFacingError'
import type {
  ConversationHostInstructionOptions,
  ConversationInput,
  ConversationModelLimits,
  ConversationSessionEvent,
} from '../types/ConversationTypes'

/** 只投递本次用户输入；图片保持真实多模态数据，历史由 Platform 持有。 */
export function toConversationInput(message: SerializedMessage): ConversationInput {
  const text = message.textBlocks.join('\n\n')
  const images = message.imageAttachments?.map((image) => ({
    type: 'image-data' as const,
    data: image.data,
    mediaType: image.mediaType,
    label: image.filename,
  }))
  if (!text.trim() && !images?.length)
    throw userFacingError('VALIDATION', '消息不能为空。', {
      key: 'errors.conversation.emptyMessage',
    })
  return { text, images, inputId: message.messageId }
}

/**
 * 一次模型请求的上下文占用：分子是供应方报告的输入 token，分母是模型驱动的输入上限（已扣输出
 * 预留与安全余量）。
 */
export function contextUsageFromProvider(input: {
  turn: number
  model: string
  inputTokens: number
  limits: ConversationModelLimits
  timestamp: number
}): Extract<StreamStatePayload, { kind: 'context-usage-estimate' }> {
  const usableContextWindow = Math.max(1, input.limits.inputTokens)
  const usage: Extract<StreamStatePayload, { kind: 'context-usage-estimate' }> = {
    kind: 'context-usage-estimate',
    turn: input.turn,
    model: input.model,
    estimatedTokens: input.inputTokens,
    contextWindow: input.limits.contextTokens,
    usableContextWindow,
    reservedOutputTokens: input.limits.contextTokens - usableContextWindow,
    percent: (input.inputTokens / usableContextWindow) * 100,
    timestamp: input.timestamp,
  }
  if (input.limits.contextWindowEstimated) usage.contextWindowEstimated = true
  return usage
}

/**
 * Platform 一次用量回报 → 用量遥测。带上这一轮的服务商，用量统计按它计价；输入含读自与写进前缀缓存的部分，
 * 供应商报告了缓存读写才带上那两个数，费用估算按缓存价算那一截，没报告就不带（不当成零）。
 */
export function usageTelemetryFromProvider(
  usage: Pick<
    Extract<ConversationSessionEvent, { type: 'usage' }>,
    'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'
  >,
  context: { turn: number; requestId?: string; provider?: string; model: string; timestamp: number }
): Extract<StreamStatePayload, { kind: 'usage-telemetry' }> {
  const telemetry: Extract<StreamStatePayload, { kind: 'usage-telemetry' }> = {
    kind: 'usage-telemetry',
    timestamp: context.timestamp,
    turn: context.turn,
    model: context.model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.inputTokens + usage.outputTokens,
    reasoningTokens: null,
    source: 'provider',
    confidence: 'high',
    coverage: 'known',
  }
  if (context.provider) telemetry.provider = context.provider
  if (context.requestId) telemetry.requestId = context.requestId
  if (isNotUndefined(usage.cacheReadTokens)) telemetry.cacheReadInputTokens = usage.cacheReadTokens
  if (isNotUndefined(usage.cacheWriteTokens))
    telemetry.cacheWriteInputTokens = usage.cacheWriteTokens
  return telemetry
}

/** 使用持久请求账补齐失败和缺计数的请求；重读仍沿同一身份修正。 */
export function usageTelemetryFromTrace(
  trace: Pick<ActTurnTrace, 'runId' | 'turnId' | 'turn' | 'modelAccounting'>,
  context: { provider?: string; model: string; timestamp: number }
): Extract<StreamStatePayload, { kind: 'usage-telemetry' }> {
  const usage = trace.modelAccounting.usage
  return {
    kind: 'usage-telemetry',
    requestId: `${trace.runId}:${trace.turnId}`,
    turn: trace.turn + 1,
    ...context,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens:
      isPresent(usage.inputTokens) && isPresent(usage.outputTokens)
        ? usage.inputTokens + usage.outputTokens
        : null,
    reasoningTokens: null,
    cacheReadInputTokens: usage.cacheReadTokens,
    cacheWriteInputTokens: usage.cacheWriteTokens,
    source: 'provider',
    confidence: usage.coverage === 'known' ? 'high' : 'low',
    coverage: usage.coverage,
  }
}

/**
 * 运行完成时的结果：目标在这次运行里改过（建立、完成、受阻、暂停），带上它现在的状态；之前就是这个状态的
 * 目标不算这次运行的，普通回复不再重复目标完成摘要。
 */
export function conversationDone(input: {
  goal: Nullable<GoalState>
  startedAt: number
}): Extract<StreamStatePayload, { kind: 'done' }> {
  const done: Extract<StreamStatePayload, { kind: 'done' }> = { kind: 'done' }
  if (input.goal && input.goal.updatedAt >= input.startedAt) done.goalStatus = input.goal.status
  return done
}

/** 按本次执行模式提供任务说明和回复语言。 */
export function buildHostInstructions(options: ConversationHostInstructionOptions): string {
  const language = options.locale === 'en-US' ? 'English' : '简体中文'
  return [
    '你是 VelarOS 助手。',
    '交付前按用户要求实测，答复报告检查结果与缺口。',
    `面向用户的回复使用${language}；代码、命令、路径和专有名词保留必要的原文。`,
    // 界面把这行注释当作这一步脚本卡的标题；模型不一定在脚本前写说明文字。
    `每段执行代码的第一行写一句注释（Shell 用 #，Node 用 //），用${language}说明这一步要做什么，不超过 30 个字。`,
    '生成包含 JavaScript、正则表达式或反斜杠的 HTML 等大段文本时，优先使用当前执行协议的 blobs 原文绑定传入内容，再用 import { blobs } from "velaros:program" 按名称读取、写文件或交给 widget.show。blobs 的 JSON 传输层仍须正确编码；读取后的原文不再经过模板字符串、String.raw 或手工反转义。',
    '展示或交付生成的 HTML 前，校验最终落盘或解码后的同一份内容：检查内联 JavaScript 语法，按浏览器的 v 标志编译 input pattern 并验证正反例；修改转义方式后重新检查全部嵌套脚本和正则。含交互的产物还要在浏览器中验证关键操作；语法检查与实际交互测试分别报告。',
    ...(options.executionModes?.includes('goal')
      ? [
          '当前启用目标模式：持续推进活动目标并核验结果；达成时用 done("完成依据") 收尾，受阻时按需查询目标能力，记录阻碍和实际依据。',
        ]
      : []),
    ...(options.executionModes?.includes('plan')
      ? [
          '当前启用计划模式：先列出可验证的步骤，再按计划继续执行，随进展更新步骤状态。',
          '步骤清单保存在工作区的计划文件，记下验收条件、当前进展和阻碍。',
        ]
      : []),
  ].join('\n')
}

/** 保留当前目标卡片的显示合同，状态来源仅由 Platform 决定。 */
export function goalArtifact(
  sessionId: string,
  goal: Nullable<GoalState>
): Nullable<ActiveContextArtifact> {
  if (!goal) return null
  return {
    id: goal.id,
    kind: 'requirement',
    scope: 'session',
    sessionId,
    status:
      goal.status === 'removed'
        ? 'archived'
        : goal.status === 'active' || goal.status === 'paused'
          ? 'active'
          : 'completed',
    title: '目标',
    content: goal.objective,
    metadata: {
      goal: true,
      goalStatus: goal.status,
      goalRevision: goal.revision,
      reason: goal.reason,
    },
    createdAt: goal.createdAt,
    updatedAt: goal.updatedAt,
  }
}

/** 运行、待答复或排队中的输入都占用当前会话。 */
export function isRuntimeStatusBusy(status: {
  readonly running?: boolean
  readonly pendingPrompt?: boolean
  readonly queuedInputs?: number
}): boolean {
  return status.running || status.pendingPrompt || (status.queuedInputs ?? 0) > 0
}

/** 运行没给具体失败原因就收尾时，告诉用户发生了什么、接下来会怎样；按这一轮的界面语言给。 */
const TerminalStatusCopy = {
  'zh-CN': {
    failed: '这一轮运行失败了，没有拿到具体原因。',
    context_blocked: '这一轮需要的材料超出了上下文容量；请精简任务，或开一个新会话再试。',
    goal_active: '助手结束了这一轮，但目标还没有记成完成；可以让它继续核实并收尾，或关掉目标模式。',
    evidence_missing: '收尾需要的材料没有完整拿到，这一轮没能完成；可以让助手缩小范围再试。',
    stale: '收尾时依据的内容已经变化，结果没能确认；可以让助手重新检查。',
    pending: '还有脚本没有执行完，这一轮没能收尾。',
  },
  'en-US': {
    failed: 'This run failed without a specific reason.',
    context_blocked:
      'This run needs more material than the context can hold; narrow the task or start a new conversation.',
    goal_active:
      'The assistant ended this run without marking the goal complete; ask it to verify and finish, or turn goal mode off.',
    evidence_missing:
      'The material needed to finish was not fully available; ask the assistant to narrow the scope and retry.',
    stale:
      'What the result relied on changed before it could be confirmed; ask the assistant to check again.',
    pending: 'Some scripts were still running, so this run could not finish.',
  },
} as const satisfies Record<AppLocale, Record<string, string>>

/** 完成检查没通过时的原因码（`reason` 冒号前的部分）对应哪句话。 */
const VerificationCopyKeys: Readonly<Record<string, keyof (typeof TerminalStatusCopy)['zh-CN']>> = {
  GOAL_ACTIVE: 'goal_active',
  GOAL_CHANGED: 'stale',
  CONTEXT_REQUIRED: 'evidence_missing',
  REQUIRED_EVIDENCE_MISSING: 'evidence_missing',
  STALE_VIEW: 'stale',
  PENDING_EXECUTIONS: 'pending',
}

/**
 * 没有具体失败原因的终态文案：最后一次没通过的完成检查认得出原因码时说那个原因，否则按终态说。
 * 原因里跟在码后面的是写给模型的说明，不给用户看。
 */
export function terminalStatusMessage(
  status: 'failed' | 'context_blocked',
  locale: AppLocale = 'zh-CN',
  verificationReason?: string
): string {
  const code = verificationReason?.split(':')[0]?.trim() ?? ''
  return TerminalStatusCopy[locale][VerificationCopyKeys[code] ?? status]
}

/** 模型用量到了每小时上限、运行会自己等着接着跑时的提示。 */
export function throttledMessage(retryAfterMs: number, locale: AppLocale = 'zh-CN'): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60_000))
  return locale === 'en-US'
    ? `The hourly model usage limit is reached; this run continues automatically in about ${minutes} min.`
    : `已到每小时的模型用量上限，约 ${minutes} 分钟后自动继续。`
}

/** 连续几步没有进展、运行暂停等下一条消息时的提示；任务保留，回一句话就换个办法接着做。 */
export function stalledMessage(repeatedSteps: number, locale: AppLocale = 'zh-CN'): string {
  return locale === 'en-US'
    ? `No progress for ${repeatedSteps} steps, so this run paused. Reply with anything and it will try another way.`
    : `连续 ${repeatedSteps} 步没有进展，已暂停；回复任意内容，它会换个办法继续。`
}
