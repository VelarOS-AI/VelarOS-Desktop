import {
  isArray,
  isEmpty,
  isNonBlankString,
  isPlainObject,
  isPresent,
  isString,
  mapDefined,
  optionalWhen,
  toOptional,
} from '@velaros-ai/core'
import { z } from 'zod'

/**
 * hook 检视域的会话磁盘记录边界解析与投影（纯函数半边，不依赖 Electron/存储）。
 *
 * 单源 zod schema 取代先前散落的 `isPlainObject` 摸黑访问：结构字段（folderId/updatedAt）
 * 逐字段宽容回退，投影 blob（messages/turnContexts/runtime 等）按原始形状透传，由
 * 各投影函数自行截断/压缩。JSON 解析失败（文件损坏）才算 parse failed。
 */

const NonBlankTrimmedString = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => !isEmpty(value))

const ChatHookSessionRecordSchema = z.object({
  /** 会话所属 folder（对话容器）id；缺失/空白视为孤儿成员（自身即 folder）。 */
  folderId: NonBlankTrimmedString.nullish()
    .catch(null)
    .transform((value) => value ?? null),
  updatedAt: z.number().catch(0),
  /** 投影透传字段：保持原始值，由投影/调用方宽容处理。 */
  title: z.unknown(),
  space: z.unknown(),
  pureChatMode: z.unknown(),
  messages: z.array(z.unknown()).catch([]),
  turnContexts: z.array(z.unknown()).catch([]),
  runtime: z.unknown(),
  contextViewStore: z.unknown(),
  trace: z.unknown(),
})

type ChatHookSessionRecord = z.infer<typeof ChatHookSessionRecordSchema>

/** 内存中的会话对象（保存快照/已解析 JSON）走同一 schema：单源边界解析。 */
function coerceChatHookSessionRecord(value: unknown): ChatHookSessionRecord {
  // 每个字段都带 catch/unknown 兜底，对任意普通对象输入解析恒成功；数组/标量按空记录处理
  // （与旧行为一致：JSON 合法但形状怪异不算失败，只有 JSON.parse 抛错才算损坏）。
  return ChatHookSessionRecordSchema.parse(isPlainObject(value) ? value : {})
}

/** 解析磁盘会话数据；JSON 损坏返回 null（调用方回 `session_data_parse_failed`）。 */
function parseChatHookSessionRecord(data: string): Nullable<ChatHookSessionRecord> {
  let raw: unknown
  try {
    raw = JSON.parse(data)
  } catch {
    // arch-guard:silent-catch-ok hook 投影读损坏 JSON 按缺席处理，调用方对 null 有兜底
    return null
  }
  return coerceChatHookSessionRecord(raw)
}

/** hook get_transcript 的数据契约（found=false 时仅回 sessionId/error）。 */
type ChatHookTranscriptData = {
  found: boolean
  sessionId: string
  error?: 'session_data_parse_failed'
  title?: unknown
  space?: unknown
  pureChatMode?: unknown
  messageCount?: number
  messages?: Array<Record<string, unknown>>
}

function truncateHookText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…(+${value.length - max} chars)` : value
}

function compactHookTranscriptBlock(block: unknown): Nullable<Record<string, unknown>> {
  if (!isPlainObject(block)) return null
  const type = (block as { type?: unknown }).type
  if (type === 'text') {
    const text = (block as { text?: unknown }).text
    return isNonBlankString(text) ? { kind: 'text', text: truncateHookText(text, 4000) } : null
  }
  if (type === 'thinking') {
    const text = (block as { text?: unknown }).text
    return isNonBlankString(text) ? { kind: 'thinking', text: truncateHookText(text, 1200) } : null
  }
  if (type === 'tool-call') {
    const call = block as {
      toolName?: unknown
      args?: unknown
      result?: unknown
      serializedResult?: unknown
      error?: unknown
      isRunning?: unknown
    }
    const resultText = isNonBlankString(call.serializedResult)
      ? call.serializedResult
      : isPresent(call.result)
        ? JSON.stringify(call.result)
        : null
    const errorText = optionalWhen(isNonBlankString, call.error)
    return {
      kind: 'tool',
      tool: isString(call.toolName) ? call.toolName : 'unknown',
      args: call.args ?? {},
      running: optionalWhen(call.isRunning, true),
      error: mapDefined(errorText, (text) => truncateHookText(text, 600)),
      result: mapDefined(toOptional(resultText), (text) => truncateHookText(text, 4000)),
    }
  }
  // 其余块（确认卡 / HTML 制品 / 定时任务提案 / flagged-task / 生成文件 / 各产品 notice）
  // 一律**截断透传**，不再压成 `{kind}` 空壳。
  //
  // 判据：压成空壳意味着"卡片问了什么、批的是哪个动作、制品是什么"事后经 hook 完全不可复原
  // ——确认卡在 runtime 里只有 pending 期间可见，resolve 之后转录是唯一现场。
  // 否决过的写法：枚举一张产品块清单逐类投影——块类型来自 core 联合 + Desktop 产品块两处，
  // 新增一类就会静默退回空壳（正是本条缺陷的成因）。透传+截断没有这个腐坏面。
  const projected = deepTruncateHookValue(block, 600)
  return {
    kind: isString(type) ? type : 'block',
    ...(isPlainObject(projected) ? projected : {}),
  }
}

function deepTruncateHookValue(value: unknown, maxStringChars: number, depth = 0): unknown {
  if (isNonBlankString(value) || isString(value))
    return (value as string).length > maxStringChars
      ? `${(value as string).slice(0, maxStringChars)}…(+${(value as string).length - maxStringChars} chars)`
      : value
  if (depth >= 8) return '…(max depth)'
  if (isArray(value)) {
    const capped = value.slice(0, 200)
    const out = capped.map((item) => deepTruncateHookValue(item, maxStringChars, depth + 1))
    if (value.length > capped.length) out.push(`…(+${value.length - capped.length} items)`)
    return out
  }
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        deepTruncateHookValue(item, maxStringChars, depth + 1),
      ])
    )
  return value
}

function compactHookDebugTurn(turn: unknown): Record<string, unknown> {
  const record = isPlainObject(turn) ? (turn as Record<string, unknown>) : {}
  return {
    turn: record.turn,
    role: record.roleLabel ?? record.roleId,
    model: record.roleRuntimeModel,
    enabledToolCategories: record.enabledToolCategories,
    contextPhaseTelemetry: record.contextPhaseTelemetry,
    allowedToolCount: isArray(record.allowedTools) ? record.allowedTools.length : undefined,
    systemPromptChars: isString(record.systemPrompt) ? record.systemPrompt.length : undefined,
    rawRequest: deepTruncateHookValue(record.messages, 6000),
    rawResponse: deepTruncateHookValue(record.assistantResponse, 6000),
  }
}

/**
 * 完整调试投影（full=true）：不截断，交出这一轮的全部上下文可观测性——供自动化测试工作台
 * 把内部 agent 的每一步与完整上下文归档到磁盘，做提示词/上下文/工具的量化优化。
 * 逐段 promptSegments（含文本）让外部能审计系统提示词的每一段；controlPlaneLedger/各 telemetry
 * 暴露注意力路由、工具分配与规划决策。
 */
function fullHookDebugTurn(turn: unknown): Record<string, unknown> {
  const record = isPlainObject(turn) ? (turn as Record<string, unknown>) : {}
  return {
    turn: record.turn,
    roleId: record.roleId,
    roleLabel: record.roleLabel,
    workflowType: record.workflowType,
    model: record.roleRuntimeModel,
    contextPhaseTelemetry: record.contextPhaseTelemetry,
    systemPrompt: record.systemPrompt,
    systemPromptChars: isString(record.systemPrompt) ? record.systemPrompt.length : undefined,
    promptSegments: record.promptSegments,
    skippedPromptSegments: record.skippedPromptSegments,
    recalledMemories: record.recalledMemories,
    devEnvironmentContext: record.devEnvironmentContext,
    stableCutoff: record.stableCutoff,
    enabledToolCategories: record.enabledToolCategories,
    allowedTools: record.allowedTools,
    toolSchemaTelemetry: record.toolSchemaTelemetry,
    toolAllocatorTelemetry: record.toolAllocatorTelemetry,
    turnPlanningTelemetry: record.turnPlanningTelemetry,
    runProfileTelemetry: record.runProfileTelemetry,
    controlPlaneLedger: record.controlPlaneLedger,
    messages: record.messages,
    assistantResponse: record.assistantResponse,
  }
}

/**
 * 会话级上下文治理投影（治理/转交可观测性）：治理状态（epoch 代数、占用、本轮 epoch 是否应用、
 * 转交布防）、handoffSuggestion 状态机、usageTelemetry 供应方真值 token。全部是已落盘字段的
 * 只读摘要，供 headless 压测断言——不加这层投影，外部只能靠截图/间接 marker 猜「治理有没有动过」。
 *
 * v1 的 contextCompaction 状态机 / lastContextCompactionAt / context-compaction trace 三项已随
 * 压缩管线一并退役：治理跑在 main 的轮边界，产物是 epoch 报告与迁移事件流，不再经渲染层状态机。
 * 「治理有没有动过」现在看 `governance.epoch`（只在真应用了迁移时才推进代数）。
 */
function projectHookSessionContextState(
  session: ChatHookSessionRecord,
  options: { usageTelemetryLimit?: number } = {}
): Record<string, unknown> {
  const runtime = isPlainObject(session.runtime) ? (session.runtime as Record<string, unknown>) : {}
  const viewStore = isPlainObject(session.contextViewStore)
    ? (session.contextViewStore as Record<string, unknown>)
    : {}
  const views = isArray(viewStore.views) ? viewStore.views : []
  const usageTelemetry = isArray(runtime.usageTelemetry) ? runtime.usageTelemetry : []
  return {
    contextViews: views.map((view) => {
      const record = isPlainObject(view) ? (view as Record<string, unknown>) : {}
      return {
        id: record.id,
        trigger: record.trigger,
        createdAt: record.createdAt,
        coveredMessageCount: record.coveredMessageCount,
        removedMessages: record.removedMessages,
        passes: record.passes,
        estimatedBefore: record.estimatedBefore,
        estimatedAfter: record.estimatedAfter,
        tokenStats: record.tokenStats,
      }
    }),
    lastContextUsageEstimate: runtime.lastContextUsageEstimate,
    // 治理状态直投：main 治理器逐轮推给渲染层的只读投影，headless 断言的唯一治理真值。
    governance: isPlainObject(runtime.lastContextUsageEstimate)
      ? (runtime.lastContextUsageEstimate as Record<string, unknown>).governance
      : undefined,
    handoffSuggestion: runtime.handoffSuggestion,
    conversationCards: deepTruncateHookValue(runtime.conversationCards, 400),
    // 供应方真值 token（含 `cacheReadInputTokens` / `cacheWriteInputTokens`——**全栈唯一**能观测
    // 缓存命中的地方，见 §RQ2）。默认只给近 12 条控体积；`full` 请求给到整个保留窗口，因为
    // 一轮多工具的回合轻易超过 12 次模型请求，按 12 条采样会漏掉整轮的缓存账。
    usageTelemetry: usageTelemetry.slice(-Math.max(1, options.usageTelemetryLimit ?? 12)),
  }
}

function compactHookTranscriptMessage(message: unknown): Record<string, unknown> {
  const record = isPlainObject(message) ? (message as Record<string, unknown>) : {}
  const blocks = isArray(record.blocks) ? record.blocks : []
  return {
    role: record.role,
    timestamp: record.timestamp,
    blocks: blocks.map(compactHookTranscriptBlock).filter(isPresent),
  }
}

export { coerceChatHookSessionRecord, compactHookTranscriptMessage, parseChatHookSessionRecord, projectHookSessionContextState }
export type { ChatHookTranscriptData }
