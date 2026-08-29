// 域：把 renderer 聊天会话快照（ChatMessage 时间线）投影成 SessionStore 树形账本 draft 序列
//     （宪章 §6 会话树 entry 类型学）。WS2 阶段 B 影子镜像 + 对账工具的**唯一投影权威**——主进程
//     旁路观察者（ChatLedgerMirror）与磁盘只读读取器（scripts/harness/session-ledger/session-archive-reader.mjs）
//     共用同一套归位规则，杜绝双投影漂移（§12.7 两个表示之间最多一个转换器）。
//
// 归位规则（宪章 §6）：
//   - text 块 → MessageEntry 的 text part；
//   - tool-call 块 → assistant tool-call part + 紧随一条 role:'tool' 的 tool-result 消息（inline result 优先，
//     缺失时 serializedResult 字符串兜底，再缺失时经注入的 offloaded 解析器读回，均无则登记缺口）；
//   - thinking / html-artifact / user-action-card / 未知块 → CustomEntry（落盘不进上下文），登记缺口；
//   - runId/turnId/timestamp 元数据、多 timeline 旁支、无持久化压缩来源、runtime marker → 会话级缺口登记。
//
// 纯函数、零 IO、零 Electron —— 供 Electron 主进程镜像与 bun 对账工具共同 import。
import type { SessionEntryDraft } from '@velaros-ai/agent'
import type { ModelMessagePart, ModelMessageRole } from '@velaros-ai/agent/protocol'
import { isArray, isEmpty, isNonBlankString, isPresent, isRecord, isString } from '@velaros-ai/core'

/** 无法干净归位到 entry 类型学的现存形状；kind 聚合、detail 为人读说明、count 为出现次数。 */
export interface LedgerShapeGap {
  kind: string
  detail: string
  count: number
}

/** 投影单条消息所需的结构子集（ChatMessage 与磁盘 chunk 消息同构，此处只声明会读到的字段）。 */
export interface ProjectableChatMessage {
  id?: Nullable<string>
  role?: Nullable<string>
  runId?: Nullable<string>
  turnId?: Nullable<string>
  timestamp?: Nullable<number>
  blocks?: Nullable<readonly unknown[]>
}

/** 一次投影的归一化输入（source-agnostic：磁盘存档与 renderer 快照都归约成这一形状）。 */
export interface ChatLedgerProjectionSource {
  sessionId: string
  /** 线性主线 timeline key（只投影这一条 spine）。 */
  activeTimelineKey: string
  /** 存档/快照里出现过的全部 timeline key（用于登记多 timeline 会话级缺口）。 */
  timelineKeys: readonly string[]
  /** active timeline 的消息（追加序）。 */
  messages: readonly ProjectableChatMessage[]
  /** manifest.session.messageRunMarkers 等 runtime 状态是否非空（登记 runtime-dropped 会话级缺口）。 */
  hasRuntimeMarkers: boolean
  /** offloaded 工具结果解析器（磁盘转换器注入 payload blob 读取；快照镜像通常不需要，缺省即不解析）。 */
  resolveOffloadedToolResult?: OffloadedToolResultResolver
}

/** offloaded 工具结果解析器：给定 ref（blob hash）返回是否命中及结果值。 */
export interface OffloadedToolResultResolver {
  (ref: string): { found: boolean; value: unknown }
}

/** 单条消息的投影产物：0..n 个 draft + 本条消息触发的缺口。 */
export interface ChatMessageProjection {
  drafts: SessionEntryDraft[]
  gaps: LedgerShapeGap[]
}

/** 整个会话的投影产物：全量 draft + 聚合缺口 + 消息条数。 */
export interface ChatLedgerProjection {
  sessionId: string
  drafts: SessionEntryDraft[]
  gaps: LedgerShapeGap[]
  messageCount: number
}

// ── 缺口 detail 文案（与磁盘转换器/阶段 A 报告逐字一致，保对账连续性）────────────────
const GapDetail = {
  multiTimeline: (count: number) =>
    `${count} 条旁支 timeline 未投影（只取 active spine，分支 fork 点重建属阶段 B）`,
  noCompactionSource:
    '当前存储不持久化压缩摘要文本，CompactionEntry 无来源形状（阶段 B：压缩须写 entry）',
  runtimeDropped:
    'messageRunMarkers / workspaceCheckpointDiff / runtime 状态属会话运行态，非转录 wire，不投影',
  unknownRole: (role: unknown) => `角色 ${String(role)} 不在 wire role 集，整条消息登记为 custom`,
  metadataDropped:
    'runId / turnId / 原始 timestamp 未进 entry 模型（createdAt 为账本追加时刻，非原始消息时刻）',
  argsNonRecord: 'tool-call args 非 record，空对象兜底',
  invalidToolIdentity: 'tool-call 缺少非空 toolCallId/toolName，不得投影成 wire 工具消息',
  block: (type: string) => `${type} 块非 wire part，登记为 custom entry（落盘不进上下文）`,
  blockUnknown: (type: unknown) => `未知块类型 ${String(type)}，登记为 custom entry`,
  emptyMissingBlocks: '消息无 wire part 也无可登记块，整条跳过',
  emptyOnlyCustom: '消息无 wire part（仅非 wire 块），MessageEntry 跳过，块另登记 custom',
  toolResultSerialized: 'tool 结果从 serializedResult 字符串回填（inline result 已卸载）',
  toolResultBlob: 'tool 结果从 offloaded blob 回填',
  toolMissingResult:
    'tool-call 无 inline 结果也无可读结果（运行中/中止的调用），无 tool-result 消息',
} as const

/** wire 消息角色集（对齐 kernel-protocol ModelMessageRoleSchema）。 */
const WIRE_ROLE_SET = new Set<string>(['system', 'user', 'assistant', 'tool'])

/** wire 角色守卫：与 WIRE_ROLE_SET 单源，投影据此收窄 role。 */
function isWireRole(value: unknown): value is ModelMessageRole {
  return isString(value) && WIRE_ROLE_SET.has(value)
}

/** 缺口累加器：同 kind 合并计数，首次出现记录 detail。 */
class ShapeGapCollector {
  private readonly byKind = new Map<string, LedgerShapeGap>()

  public bump(kind: string, detail: string): void {
    const existing = this.byKind.get(kind)
    if (existing) {
      existing.count += 1
      return
    }
    this.byKind.set(kind, { kind, detail, count: 1 })
  }

  public toArray(): LedgerShapeGap[] {
    return [...this.byKind.values()]
  }
}

/** 会话级缺口（多 timeline / 无压缩来源 / runtime marker）——每会话最多各登记一次。 */
export function collectSessionLevelGaps(
  source: Pick<
    ChatLedgerProjectionSource,
    'activeTimelineKey' | 'timelineKeys' | 'hasRuntimeMarkers'
  >
): LedgerShapeGap[] {
  const collector = new ShapeGapCollector()
  const otherTimelines = source.timelineKeys.filter(
    (key) => key !== source.activeTimelineKey && key !== ''
  )
  if (!isEmpty(otherTimelines)) {
    collector.bump('session:multi-timeline', GapDetail.multiTimeline(otherTimelines.length))
  }
  collector.bump('session:no-compaction-source', GapDetail.noCompactionSource)
  if (source.hasRuntimeMarkers) {
    collector.bump('session:manifest-runtime-dropped', GapDetail.runtimeDropped)
  }
  return collector.toArray()
}

/** 投影单条消息 → 0..n 个 entry draft（供镜像逐条追加并建立 messageId→entryId 映射）。 */
export function projectChatMessageToDrafts(
  message: ProjectableChatMessage,
  options: { resolveOffloadedToolResult?: OffloadedToolResultResolver } = {}
): ChatMessageProjection {
  const collector = new ShapeGapCollector()
  const drafts: SessionEntryDraft[] = []
  const role = message.role

  if (!isWireRole(role)) {
    collector.bump('message:unknown-role', GapDetail.unknownRole(role))
    drafts.push({
      type: 'custom',
      customType: `unsupported-message:${String(role)}`,
      data: message,
    })
    return { drafts, gaps: collector.toArray() }
  }

  // runId / turnId / 原始 timestamp 不进 MessageEntry（entry 只有引擎 createdAt）——登记一次。
  if (isPresent(message.runId) || isPresent(message.turnId) || isPresent(message.timestamp)) {
    collector.bump('message:metadata-dropped', GapDetail.metadataDropped)
  }

  const parts: ModelMessagePart[] = []
  const trailing: SessionEntryDraft[] = [] // tool-result 消息 + custom 块，紧随本条消息之后追加
  const blocks = isArray(message.blocks) ? message.blocks : []
  for (const block of blocks) {
    projectBlock(block, parts, trailing, collector, options)
  }

  if (!isEmpty(parts)) {
    drafts.push({ type: 'message', message: { role, content: parts } })
  } else if (isEmpty(trailing)) {
    collector.bump('message:empty-content-skipped', GapDetail.emptyMissingBlocks)
  } else {
    collector.bump('message:empty-content-skipped', GapDetail.emptyOnlyCustom)
  }
  for (const entry of trailing) drafts.push(entry)
  return { drafts, gaps: collector.toArray() }
}

/** 投影整个会话（会话级缺口 + 逐消息 draft），供磁盘转换器一次性调用。 */
export function projectChatSessionToLedgerDrafts(
  source: ChatLedgerProjectionSource
): ChatLedgerProjection {
  const collector = new ShapeGapCollector()
  const drafts: SessionEntryDraft[] = []
  for (const gap of collectSessionLevelGaps(source)) mergeGap(collector, gap)
  for (const message of source.messages) {
    const projection = projectChatMessageToDrafts(message, {
      resolveOffloadedToolResult: source.resolveOffloadedToolResult,
    })
    for (const draft of projection.drafts) drafts.push(draft)
    for (const gap of projection.gaps) mergeGap(collector, gap)
  }
  return {
    sessionId: source.sessionId,
    drafts,
    gaps: collector.toArray(),
    messageCount: source.messages.length,
  }
}

// ── 私有辅助 ──────────────────────────────────────────────────────────────────────

function projectBlock(
  block: unknown,
  parts: ModelMessagePart[],
  trailing: SessionEntryDraft[],
  collector: ShapeGapCollector,
  options: { resolveOffloadedToolResult?: OffloadedToolResultResolver }
): void {
  if (!isRecord(block)) {
    collector.bump('block:unknown', GapDetail.blockUnknown(block))
    trailing.push({ type: 'custom', customType: 'unsupported-block:unnamed', data: block })
    return
  }
  const type = block.type
  switch (type) {
    case 'text': {
      parts.push({ type: 'text', text: isString(block.text) ? block.text : '' })
      return
    }
    case 'tool-call': {
      if (!isNonBlankString(block.toolCallId) || !isNonBlankString(block.toolName)) {
        collector.bump('tool-call:invalid-identity', GapDetail.invalidToolIdentity)
        trailing.push({
          type: 'custom',
          customType: 'unsupported-block:invalid-tool-call',
          data: block,
        })
        return
      }
      const toolCallId = block.toolCallId.trim()
      const toolName = block.toolName.trim()
      parts.push({
        type: 'tool-call',
        toolCallId,
        toolName,
        input: coerceToolInput(block.args, collector),
      })
      const resolved = resolveToolResult(block, collector, options)
      if (resolved.present) {
        trailing.push({
          type: 'message',
          message: {
            role: 'tool',
            content: [{ type: 'tool-result', toolCallId, toolName, output: resolved.output }],
          },
        })
      }
      return
    }
    case 'thinking':
    case 'html-artifact':
    case 'user-action-card': {
      collector.bump(`block:${type}`, GapDetail.block(type))
      trailing.push({ type: 'custom', customType: `unsupported-block:${type}`, data: block })
      return
    }
    default: {
      collector.bump('block:unknown', GapDetail.blockUnknown(type))
      trailing.push({
        type: 'custom',
        customType: `unsupported-block:${isString(type) ? type : 'unnamed'}`,
        data: block,
      })
    }
  }
}

/** 把 tool-call 块的 args 强制成 wire input 需要的 record；非 record 时空对象兜底并登记。 */
function coerceToolInput(args: unknown, collector: ShapeGapCollector): Record<string, unknown> {
  if (isRecord(args)) return args
  if (!isPresent(args)) return {}
  collector.bump('tool-call:args-non-record', GapDetail.argsNonRecord)
  return {}
}

/** 解析 tool-call 块的结果：inline result → serializedResult 字符串 → offloaded blob → 缺失。 */
function resolveToolResult(
  block: Record<string, unknown>,
  collector: ShapeGapCollector,
  options: { resolveOffloadedToolResult?: OffloadedToolResultResolver }
): { present: boolean; output: unknown } {
  if (isPresent(block.result)) return { present: true, output: block.result }
  if (isNonBlankString(block.serializedResult)) {
    collector.bump('tool-result:serialized-hydrated', GapDetail.toolResultSerialized)
    return { present: true, output: block.serializedResult }
  }
  const ref = firstStringRef(
    block.serializedResultRef,
    block.resultRef,
    block.resultStoredInWorkspace
  )
  if (isString(ref) && options.resolveOffloadedToolResult) {
    const blob = options.resolveOffloadedToolResult(ref)
    if (blob.found) {
      collector.bump('tool-result:payload-blob-hydrated', GapDetail.toolResultBlob)
      return { present: true, output: blob.value }
    }
  }
  collector.bump('tool-call:missing-result', GapDetail.toolMissingResult)
  return { present: false, output: null }
}

/** 取第一个字符串 ref（offloaded 结果的 blob 定位键）。 */
function firstStringRef(...candidates: unknown[]): Nullable<string> {
  for (const candidate of candidates) {
    if (isString(candidate)) return candidate
  }
  return null
}

/** 把逐消息缺口并入会话级累加器（保持同 kind 计数合并）。 */
function mergeGap(collector: ShapeGapCollector, gap: LedgerShapeGap): void {
  for (let i = 0; i < gap.count; i += 1) collector.bump(gap.kind, gap.detail)
}
