import type { ExecutionPendingInteractionSnapshot } from '@velaros/ipc/protocol'
import { z } from 'zod'

import {
  isArray,
  isEmpty,
  isNonBlankString,
  isNumber,
  isPlainObject,
  isPresent,
  isString,
  mapDefined,
  optionalWhen,
  toOptional,
} from '@velaros-ai/velaros/core'

import type {
  ChatHookWaitSettleReason,
  HookPendingConfirmationProjection,
} from '../types/InspectionTypes'
import type { ChatHookSessionRecord } from '../types/InspectionTypes'

/**
 * hook 检视域的会话磁盘记录边界解析与投影（纯函数半边，不依赖 Electron/存储）。
 *
 * 只接受 JSON 对象；归属与展示字段按投影需要读取，块详情由各投影函数截断。
 */

export const ChatHookSessionRecordSchema = z.object({
  /** 会话所属 folder（对话容器）id；缺失/空白视为孤儿成员（自身即 folder）。 */
  folderId: z.string().trim().min(1).nullable().catch(null),
  /** 投影透传字段：保持原始值，由投影/调用方宽容处理。 */
  title: z.unknown().optional(),
  space: z.unknown().optional(),
  messages: z.array(z.unknown()).catch([]),
  /** 子 Agent 线程（ScriptAct 子任务），调试投影原样截断后给出。 */
  workerThreads: z.array(z.unknown()).catch([]),
  turnContexts: z.array(z.unknown()).catch([]),
  runtime: z.unknown().optional(),
})

/** JSON 损坏或顶层不是对象时返回 null，调用方报告 session_data_parse_failed。 */
function parseChatHookSessionRecord(data: string): Nullable<ChatHookSessionRecord> {
  let raw: unknown
  try {
    raw = JSON.parse(data)
  } catch {
    // arch-guard:silent-catch-ok hook 投影读损坏 JSON 按缺席处理，调用方对 null 有兜底
    return null
  }
  const parsed = ChatHookSessionRecordSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

function truncateHookText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…(+${value.length - max} chars)` : value
}

function compactHookTranscriptBlock(block: unknown): Nullable<Record<string, unknown>> {
  if (!isPlainObject(block)) return null
  const type = block.type
  if (type === 'text') {
    const text = block.text
    return isNonBlankString(text) ? { kind: 'text', text: truncateHookText(text, 4000) } : null
  }
  if (type === 'thinking') {
    const text = block.text
    return isNonBlankString(text) ? { kind: 'thinking', text: truncateHookText(text, 1200) } : null
  }
  if (type === 'tool-call') {
    const call = block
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
  if (isString(value)) return truncateHookText(value, maxStringChars)
  if (depth >= 8) return '…(max depth)'
  if (isArray(value)) {
    const capped = value.slice(0, 200)
    const out = capped.map((item) => deepTruncateHookValue(item, maxStringChars, depth + 1))
    if (value.length > capped.length) out.push(`…(+${value.length - capped.length} items)`)
    return out
  }
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        deepTruncateHookValue(item, maxStringChars, depth + 1),
      ])
    )
  return value
}

/** 从产品快照读取 Platform 展示证据；完整原文仍由 Platform trace 保存。 */
function projectHookPlatformDebug(
  session: ChatHookSessionRecord,
  options: { full: boolean; limit?: number }
) {
  const requests = session.turnContexts.flatMap((turn) => {
    if (!isPlainObject(turn) || !isPlainObject(turn.requestSnapshot)) return []
    const request = turn.requestSnapshot
    return isString(request.id) &&
      request.id.startsWith('conversation:request:') &&
      isPlainObject(request.summary)
      ? [request]
      : []
  })
  const executions = session.messages.flatMap<Record<string, unknown> & { id: string }>(
    (message) => {
      if (!isPlainObject(message) || !isArray(message.blocks)) return []
      return message.blocks.flatMap((block) => {
        if (!isPlainObject(block) || block.type !== 'script-execution' || !isString(block.id))
          return []
        const projected = deepTruncateHookValue(block, options.full ? 32000 : 2000)
        return isPlainObject(projected) ? [{ ...projected, id: block.id }] : []
      })
    }
  )
  const workerThreads = session.workerThreads.flatMap((thread) => {
    const projected = deepTruncateHookValue(thread, options.full ? 32000 : 2000)
    return isPlainObject(projected) ? [projected] : []
  })
  if (isEmpty(requests) && isEmpty(executions) && isEmpty(workerThreads)) return null
  const limit =
    isNumber(options.limit) && Number.isSafeInteger(options.limit) && options.limit > 0
      ? Math.min(options.limit, 24)
      : 24
  return {
    source: 'saved-session' as const,
    requestCount: requests.length,
    requests: requests
      .slice(-limit)
      .map((value) =>
        options.full ? deepTruncateHookValue(value, 32000) : deepTruncateHookValue(value, 2000)
      ),
    executionCount: executions.length,
    executions: executions.slice(-200),
    workerThreadCount: workerThreads.length,
    workerThreads: workerThreads.slice(-200),
  }
}

/**
 * 会话的用量投影：最近一次模型请求的上下文占用，加上供应方报告的逐次用量。都是已落盘字段的只读
 * 摘要，供 headless 断言；关于上下文，Desktop 这一侧记下来的只有这两样。
 */
function projectHookSessionContextState(
  session: ChatHookSessionRecord,
  options: { usageTelemetryLimit?: number } = {}
): Record<string, unknown> {
  const runtime: Record<string, unknown> = isPlainObject(session.runtime) ? session.runtime : {}
  const usageTelemetry = isArray(runtime.usageTelemetry) ? runtime.usageTelemetry : []
  return {
    lastContextUsageEstimate: runtime.lastContextUsageEstimate,
    // 默认返回最近 12 条，full 的摘要预算是 200 条；完整请求账从 Platform trace 读取。
    usageTelemetry: usageTelemetry.slice(-Math.max(1, options.usageTelemetryLimit ?? 12)),
  }
}

function compactHookTranscriptMessage(message: unknown): Record<string, unknown> {
  const record: Record<string, unknown> = isPlainObject(message) ? message : {}
  const blocks = isArray(record.blocks) ? record.blocks : []
  return {
    role: record.role,
    timestamp: record.timestamp,
    blocks: blocks.map(compactHookTranscriptBlock).filter(isPresent),
  }
}

export {
  compactHookTranscriptMessage,
  parseChatHookSessionRecord,
  projectHookPlatformDebug,
  projectHookSessionContextState,
}

/** 历史 Hook 只交付当前产品标题和空间的标量摘要。 */
export function historyEventPayload(value: unknown): Record<string, unknown> {
  const session: Record<string, unknown> = isPlainObject(value) ? value : {}
  return {
    title: isNonBlankString(session.title) ? session.title.trim() : null,
    space: isNonBlankString(session.space) ? session.space.trim() : null,
  }
}

/**
 * 收尾原因的判定（纯函数，优先级从"最能解释这次返回"到最弱）。
 *
 * 顺序不可换：id 不存在时其它位全无意义；停在待用户处理时"忙不忙"说的不是同一件事；
 * 仍在跑却到点了就是超时。剩下的三格才是本轮真正要分开的「跑完 / 早就跑完 / 从未起跑」。
 */
export function resolveWaitSettleReason(input: {
  found: boolean
  pendingUser: boolean
  timedOut: boolean
  observedRunning: boolean
  /** 该会话在本进程里跑过没有。 */
  everRan: boolean
}): ChatHookWaitSettleReason {
  if (!input.found) return 'session-not-found'
  if (input.pendingUser) return 'pending-user'
  if (input.timedOut) return 'timeout'
  if (input.observedRunning) return 'completed'
  return input.everRan ? 'already-idle' : 'never-ran'
}

/**
 * Headless 驱动要拿到与界面同一张卡的种类、选项 id 与字段 id，才能给出合法的回答；只给说明会逼调用方去翻
 * transcript 猜。
 */
export function projectHookPendingConfirmation(
  card: Extract<ExecutionPendingInteractionSnapshot, { kind: 'confirmation' }>
): HookPendingConfirmationProjection {
  const projection: HookPendingConfirmationProjection = {
    confirmationId: card.confirmationId,
    cardKind: card.cardKind,
    message: card.message.slice(0, 600),
  }
  if (card.options) projection.options = card.options
  if (card.multiple) projection.multiple = true
  if (card.allowText) projection.allowText = true
  if (card.fields) projection.fields = card.fields
  if (card.operation) projection.operation = card.operation
  return projection
}
