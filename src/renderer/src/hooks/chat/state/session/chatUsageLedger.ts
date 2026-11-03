import type { StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import { isArray, isFiniteNumber, isPresent, toNullable } from '@velaros-ai/velaros/core'

/** 用量以请求身份建立不可变平衡索引；磁盘仍存普通记录数组。 */
interface UsageNode {
  readonly key: string
  readonly order: number
  readonly value: StreamUsageTelemetryPayload
  readonly left: Nullable<UsageNode>
  readonly right: Nullable<UsageNode>
  readonly height: number
  readonly count: number
}

interface ChatUsageLedger {
  readonly root: Nullable<UsageNode>
  readonly history: Nullable<UsageNode>
}

export type ChatUsageRecords = ChatUsageLedger | StreamUsageTelemetryPayload[]

export function usageRequestIdentity(value: StreamUsageTelemetryPayload): string {
  return JSON.stringify(
    value.requestId
      ? ['request', value.requestId]
      : ['legacy', value.turn, value.timestamp, value.model, toNullable(value.provider)]
  )
}

function node(
  key: string,
  value: StreamUsageTelemetryPayload,
  left: Nullable<UsageNode>,
  right: Nullable<UsageNode>,
  order: number
): UsageNode {
  return {
    key,
    order,
    value,
    left,
    right,
    height: 1 + Math.max(left?.height ?? 0, right?.height ?? 0),
    count: 1 + (left?.count ?? 0) + (right?.count ?? 0),
  }
}

function rotateLeft(root: UsageNode): UsageNode {
  const right = root.right!
  return node(
    right.key,
    right.value,
    node(root.key, root.value, root.left, right.left, root.order),
    right.right,
    right.order
  )
}

function rotateRight(root: UsageNode): UsageNode {
  const left = root.left!
  return node(
    left.key,
    left.value,
    left.left,
    node(root.key, root.value, left.right, root.right, root.order),
    left.order
  )
}

function put(
  root: Nullable<UsageNode>,
  key: string,
  value: StreamUsageTelemetryPayload,
  order = 0
): UsageNode {
  if (!root) return node(key, value, null, null, order)
  if (key === root.key) {
    if (value === root.value) return root
    // 实时 usage 可能早于审计提交；较早的未知快照不能覆盖已收到的真实计数。
    if (
      (value.coverage === 'unknown' || value.coverage === 'inflight') &&
      isPresent(root.value.inputTokens) &&
      isPresent(root.value.outputTokens)
    )
      return root
    const corrected = { ...value, timestamp: root.value.timestamp }
    // 同一请求不会随着后来的模型选择更换身份，缺身份的补账保留首次已知事实。
    if (root.value.provider) corrected.provider = root.value.provider
    if (root.value.model && root.value.model !== 'auto') corrected.model = root.value.model
    if (isPresent(root.value.costUsd) && !isPresent(value.costUsd))
      corrected.costUsd = root.value.costUsd
    return node(key, corrected, root.left, root.right, root.order)
  }
  const isLeft = order < root.order || (order === root.order && key < root.key)
  const prior = isLeft ? root.left : root.right
  const child = put(prior, key, value, order)
  if (child === prior) return root
  let next = isLeft
    ? node(root.key, root.value, child, root.right, root.order)
    : node(root.key, root.value, root.left, child, root.order)
  const balance = (next.left?.height ?? 0) - (next.right?.height ?? 0)
  if (balance > 1) {
    if ((next.left!.left?.height ?? 0) < (next.left!.right?.height ?? 0))
      next = node(next.key, next.value, rotateLeft(next.left!), next.right, next.order)
    return rotateRight(next)
  }
  if (balance < -1) {
    if ((next.right!.right?.height ?? 0) < (next.right!.left?.height ?? 0))
      next = node(next.key, next.value, next.left, rotateRight(next.right!), next.order)
    return rotateLeft(next)
  }
  return next
}

/** 旧存档在恢复边界一次建立索引，同身份的迟到修正保留第一次计量时间。 */
export function createUsageLedger(
  records: readonly StreamUsageTelemetryPayload[]
): ChatUsageLedger {
  let root: Nullable<UsageNode> = null
  let history: Nullable<UsageNode> = null
  for (const record of records) {
    const key = usageRequestIdentity(record)
    root = put(root, key, record)
    const resolved = find(root, key)!
    history = put(history, key, resolved, historyOrder(resolved))
  }
  return { root, history }
}

function historyOrder(value: StreamUsageTelemetryPayload): number {
  return isFiniteNumber(value.timestamp) ? value.timestamp : 0
}

function find(root: Nullable<UsageNode>, key: string): Nullable<StreamUsageTelemetryPayload> {
  let cursor = root
  while (cursor) {
    if (key === cursor.key) return cursor.value
    cursor = key < cursor.key ? cursor.left : cursor.right
  }
  return null
}

export function updateUsageLedger(
  records: ChatUsageRecords,
  value: StreamUsageTelemetryPayload
): ChatUsageLedger {
  const ledger = isArray(records) ? createUsageLedger(records) : records
  const key = usageRequestIdentity(value)
  const root = put(ledger.root, key, value)
  if (root === ledger.root) return ledger
  const resolved = find(root, key)!
  return { root, history: put(ledger.history, key, resolved, historyOrder(resolved)) }
}

/** 按索引分页，跳过整个子树；调用方决定展示或汇总的范围。 */
export function usageLedgerPage(
  records: ChatUsageRecords,
  offset = 0,
  limit = Infinity
): StreamUsageTelemetryPayload[] {
  if (isArray(records)) return records.slice(offset, offset + limit)
  const result: StreamUsageTelemetryPayload[] = []
  const visit = (root: Nullable<UsageNode>, start: number): void => {
    if (!root || result.length >= limit || start + root.count <= offset) return
    const index = start + (root.left?.count ?? 0)
    visit(root.left, start)
    if (index >= offset && result.length < limit) result.push(root.value)
    visit(root.right, index + 1)
  }
  visit(records.root, 0)
  return result
}

/** 最新记录在前；同毫秒以请求身份稳定排序，补账保持首次请求的时间和页位置。 */
export function usageLedgerHistoryPage(
  records: ChatUsageRecords,
  offset = 0,
  limit = 25
): StreamUsageTelemetryPayload[] {
  const ledger = isArray(records) ? createUsageLedger(records) : records
  const result: StreamUsageTelemetryPayload[] = []
  const startOffset = Math.max(0, Math.floor(offset))
  const count = Math.max(0, Math.floor(limit))
  const visit = (root: Nullable<UsageNode>, start: number): void => {
    if (!root || result.length >= count || start + root.count <= startOffset) return
    const index = start + (root.right?.count ?? 0)
    visit(root.right, start)
    if (index >= startOffset && result.length < count) result.push(root.value)
    visit(root.left, index + 1)
  }
  visit(ledger.history, 0)
  return result
}

/** 缓存不可变子树的聚合；新请求和补账只重算变动路径。合并函数不得修改参数。 */
export function createUsageLedgerAggregation<T>(options: {
  empty: T
  record: (value: StreamUsageTelemetryPayload) => T
  merge: (left: T, right: T) => T
}): (records: ChatUsageRecords) => T {
  const nodes = new WeakMap<UsageNode, T>()
  const values = new WeakMap<StreamUsageTelemetryPayload, T>()
  const resolve = (value: StreamUsageTelemetryPayload): T => {
    if (values.has(value)) return values.get(value)!
    const result = options.record(value)
    values.set(value, result)
    return result
  }
  const visit = (root: Nullable<UsageNode>): T => {
    if (!root) return options.empty
    if (nodes.has(root)) return nodes.get(root)!
    const result = options.merge(
      options.merge(visit(root.left), resolve(root.value)),
      visit(root.right)
    )
    nodes.set(root, result)
    return result
  }
  return (records) =>
    isArray(records)
      ? records.reduce(
          (result, value) => options.merge(result, options.record(value)),
          options.empty
        )
      : visit(records.root)
}

interface UsageLedgerTotals {
  readonly requests: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly totalTokens: number
  readonly unknownRequests: number
  readonly inflightRequests: number
  readonly costUsd: number
  readonly unknownCostRequests: number
  readonly unresolvedModels: number
}

/** 有原始服务商与模型的请求不依赖后续会话配置，历史费用可稳定增量汇总。 */
export function hasRecordedUsageModel(value: StreamUsageTelemetryPayload): boolean {
  return !!value.provider && !!value.model && value.model !== 'auto'
}

const emptyTotals: UsageLedgerTotals = {
  requests: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  unknownRequests: 0,
  inflightRequests: 0,
  costUsd: 0,
  unknownCostRequests: 0,
  unresolvedModels: 0,
}

function knownAmount(value: LooseOptional<number>): number {
  return isFiniteNumber(value) ? Math.max(0, value) : 0
}

export const usageLedgerTotals = createUsageLedgerAggregation<UsageLedgerTotals>({
  empty: emptyTotals,
  record: (value) => ({
    requests: 1,
    inputTokens: knownAmount(value.inputTokens),
    outputTokens: knownAmount(value.outputTokens),
    totalTokens: isFiniteNumber(value.totalTokens)
      ? Math.max(0, value.totalTokens)
      : knownAmount(value.inputTokens) + knownAmount(value.outputTokens),
    unknownRequests:
      value.coverage === 'unknown' ||
      value.coverage === 'inflight' ||
      !isFiniteNumber(value.inputTokens) ||
      !isFiniteNumber(value.outputTokens)
        ? 1
        : 0,
    inflightRequests: value.coverage === 'inflight' ? 1 : 0,
    costUsd: knownAmount(value.costUsd),
    unknownCostRequests: isFiniteNumber(value.costUsd) ? 0 : 1,
    unresolvedModels: hasRecordedUsageModel(value) ? 0 : 1,
  }),
  merge: (left, right) => ({
    requests: left.requests + right.requests,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    totalTokens: left.totalTokens + right.totalTokens,
    unknownRequests: left.unknownRequests + right.unknownRequests,
    inflightRequests: left.inflightRequests + right.inflightRequests,
    costUsd: left.costUsd + right.costUsd,
    unknownCostRequests: left.unknownCostRequests + right.unknownCostRequests,
    unresolvedModels: left.unresolvedModels + right.unresolvedModels,
  }),
})
