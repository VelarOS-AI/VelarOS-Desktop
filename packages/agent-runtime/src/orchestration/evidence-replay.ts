export type ExpectedFactStatus = 'satisfied' | 'uncertain' | 'contradicted' | 'truncated'

export interface EvidenceOperation {
  id: string
  tool: string
  args: Record<string, unknown>
  purpose?: string
  expectedFact?: string
  maxCapsuleChars?: number
}

export interface EvidenceCapsuleRange {
  startLine?: number
  endLine?: number
  startOffset?: number
  endOffset?: number
}

export interface EvidenceCapsule {
  id: string
  sourceOp: string
  tool: string
  path: Nullable<string>
  revision?: string
  baseRevision?: string
  contentHash?: string
  range?: EvidenceCapsuleRange
  snippet?: string
  symbol?: string
  factSummary: string
  expectedFact?: string
  expectedFactStatus?: ExpectedFactStatus
  truncatedReason?: string
  metadata?: Record<string, unknown>
}

export interface EvidenceReplayFailure {
  sourceOp: string
  tool: string
  error: string
}

export interface EvidenceReplayToolCall {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  operation: EvidenceOperation
  abortSignal?: AbortSignal
}

export type EvidenceReplayToolResult =
  | { ok: true; output: unknown }
  | { ok: false; error: string }

export interface EvidenceReplayToolExecutor {
  executeTool(input: EvidenceReplayToolCall): Promise<EvidenceReplayToolResult>
}

export interface EvidenceReplayRunInput {
  operations: EvidenceOperation[]
  abortSignal?: AbortSignal
  maxCapsuleChars?: number
  maxCapsulesPerOperation?: number
}

export interface EvidenceReplayRunResult {
  capsules: EvidenceCapsule[]
  failures: EvidenceReplayFailure[]
  partial: boolean
  replayToolCallIds: string[]
}

const DefaultCapsuleChars = 6_000
const DefaultMaxCapsulesPerOperation = 8

/** 负责按证据操作重新读取上下文，并把结果整理成可注入的证据胶囊。 */
export class EvidenceReplayRunner {
  constructor(private readonly executor: EvidenceReplayToolExecutor) {}

  /** 执行一组证据回放操作，收集成功胶囊、失败记录和回放工具调用标识。 */
  public async run(input: EvidenceReplayRunInput): Promise<EvidenceReplayRunResult> {
    const capsules: EvidenceCapsule[] = []
    const failures: EvidenceReplayFailure[] = []
    const replayToolCallIds: string[] = []

    for (const [index, operation] of input.operations.entries()) {
      input.abortSignal?.throwIfAborted()
      const toolCallId = buildReplayToolCallId(operation, index)
      replayToolCallIds.push(toolCallId)
      const result = await this.executor.executeTool({
        toolCallId,
        toolName: operation.tool,
        args: operation.args,
        operation,
        abortSignal: input.abortSignal,
      })

      if (!result.ok) {
        failures.push({
          sourceOp: operation.id,
          tool: operation.tool,
          error: result.error,
        })
        continue
      }

      capsules.push(
        ...buildEvidenceCapsules(operation, result.output, {
          maxCapsuleChars: operation.maxCapsuleChars ?? input.maxCapsuleChars ?? DefaultCapsuleChars,
          maxCapsules: input.maxCapsulesPerOperation ?? DefaultMaxCapsulesPerOperation,
        })
      )
    }

    return {
      capsules,
      failures,
      partial:
        failures.length > 0 ||
        capsules.length < input.operations.length ||
        capsules.some((capsule) => isExpectedFactIncomplete(capsule)),
      replayToolCallIds,
    }
  }
}

interface EvidenceCapsuleBuildOptions {
  maxCapsuleChars: number
  maxCapsules: number
}

export function buildEvidenceCapsules(
  operation: EvidenceOperation,
  output: unknown,
  options: EvidenceCapsuleBuildOptions
): EvidenceCapsule[] {
  const items = collectEvidenceItems(output).slice(0, Math.max(1, options.maxCapsules))

  return items.map((item, index) =>
    buildEvidenceCapsule(operation, item, index, options.maxCapsuleChars)
  )
}

function buildEvidenceCapsule(
  operation: EvidenceOperation,
  item: unknown,
  index: number,
  maxCapsuleChars: number
): EvidenceCapsule {
  const record = asRecord(item)
  const path = record ? readPath(record) : null
  const revision = record ? readRevision(record) : null
  const baseRevision = record ? readBaseRevision(record) : null
  const range = record ? readRange(record) : null
  const symbol = record ? readString(record, 'symbol') ?? readString(record, 'name') : null
  const rawSnippet = readSnippet(item)
  const truncatedSnippet = truncate(rawSnippet, maxCapsuleChars)
  const outputTruncated = record ? readBoolean(record, 'truncated') === true : false
  const truncatedReason =
    truncatedSnippet.truncated || outputTruncated
      ? truncatedSnippet.truncated
        ? `maxCapsuleChars:${maxCapsuleChars}`
        : 'tool-result-truncated'
      : undefined
  const expectedFactStatus = resolveExpectedFactStatus(
    operation.expectedFact,
    truncatedSnippet.text,
    !!truncatedReason
  )

  return {
    id: `${operation.id}:${index + 1}`,
    sourceOp: operation.id,
    tool: operation.tool,
    path,
    ...(revision ? { revision } : {}),
    ...(baseRevision ? { baseRevision } : {}),
    ...(rawSnippet ? { contentHash: hashText(rawSnippet) } : {}),
    ...(range ? { range } : {}),
    ...(truncatedSnippet.text ? { snippet: truncatedSnippet.text } : {}),
    ...(symbol ? { symbol } : {}),
    factSummary: buildFactSummary(operation, path, expectedFactStatus),
    ...(operation.expectedFact ? { expectedFact: operation.expectedFact } : {}),
    ...(expectedFactStatus ? { expectedFactStatus } : {}),
    ...(truncatedReason ? { truncatedReason } : {}),
    metadata: {
      replayTool: operation.tool,
      purpose: (isPresent(operation.purpose) ? operation.purpose : null),
    },
  }
}

function collectEvidenceItems(output: unknown): unknown[] {
  const record = asRecord(output)
  if (!record) {
    return [output]
  }

  for (const key of ['files', 'matches', 'results', 'items', 'entries']) {
    const value = record[key]
    if (Array.isArray(value) && value.length) {
      return value
    }
  }

  return [output]
}

function readPath(record: Record<string, unknown>): Nullable<string> {
  const snapshot = asRecord(record.snapshot)
  const target = asRecord(record.target)
  return (
    readString(record, 'path') ??
    readString(record, 'file') ??
    readString(record, 'filename') ??
    (snapshot ? readString(snapshot, 'path') : null) ??
    (target ? readString(target, 'path') : null)
  )
}

function readRevision(record: Record<string, unknown>): Nullable<string> {
  const snapshot = asRecord(record.snapshot)
  return (
    readString(record, 'revision') ??
    (snapshot ? readString(snapshot, 'revision') : null) ??
    readString(record, 'newRevision')
  )
}

function readBaseRevision(record: Record<string, unknown>): Nullable<string> {
  const snapshot = asRecord(record.snapshot)
  return (
    readString(record, 'baseRevision') ??
    readString(record, 'oldRevision') ??
    (snapshot ? readString(snapshot, 'baseRevision') : null)
  )
}

function readRange(record: Record<string, unknown>): Nullable<EvidenceCapsuleRange> {
  const range = asRecord(record.range)
  const source = range ?? record
  const capsuleRange: EvidenceCapsuleRange = {}
  addNumber(capsuleRange, 'startLine', readNumber(source, 'startLine'))
  addNumber(capsuleRange, 'endLine', readNumber(source, 'endLine'))
  addNumber(capsuleRange, 'startOffset', readNumber(source, 'startOffset'))
  addNumber(capsuleRange, 'endOffset', readNumber(source, 'endOffset'))
  return Object.keys(capsuleRange).length ? capsuleRange : null
}

function readSnippet(item: unknown): string {
  const record = asRecord(item)
  if (!record) {
    return typeof item === 'string' ? item : stableStringify(item)
  }

  return (
    readString(record, 'content') ??
    readString(record, 'text') ??
    readString(record, 'snippet') ??
    readString(record, 'excerpt') ??
    readString(record, 'summary') ??
    stableStringify(item)
  )
}

function resolveExpectedFactStatus(
  expectedFact: string | undefined,
  snippet: string,
  truncated: boolean
): ExpectedFactStatus | undefined {
  const normalizedFact = expectedFact?.trim().toLowerCase()
  if (!normalizedFact) {
    return undefined
  }

  if (snippet.toLowerCase().includes(normalizedFact)) {
    return 'satisfied'
  }

  return truncated ? 'truncated' : 'uncertain'
}

function isExpectedFactIncomplete(capsule: EvidenceCapsule): boolean {
  return !!capsule.expectedFact && capsule.expectedFactStatus !== 'satisfied'
}

function buildFactSummary(
  operation: EvidenceOperation,
  path: Nullable<string>,
  expectedFactStatus: ExpectedFactStatus | undefined
): string {
  const target = path ? ` for ${path}` : ''
  const purpose = operation.purpose?.trim()
  if (purpose) {
    return expectedFactStatus ? `${purpose} (${expectedFactStatus})` : purpose
  }

  const expectedFact = operation.expectedFact?.trim()
  if (expectedFact) {
    return `Replay evidence${target}: ${expectedFact} (${expectedFactStatus ?? 'uncertain'})`
  }

  return `Replay evidence${target} from ${operation.tool}`
}

function buildReplayToolCallId(operation: EvidenceOperation, index: number): string {
  const safeId = operation.id.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '')
  return `replay:${safeId || 'op'}:${index + 1}`
}

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Record<string, unknown>, key: string): Nullable<string> {
  const value = record[key]
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(record: Record<string, unknown>, key: string): Nullable<number> {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readBoolean(record: Record<string, unknown>, key: string): Nullable<boolean> {
  const value = record[key]
  return typeof value === 'boolean' ? value : null
}

function addNumber(
  target: EvidenceCapsuleRange,
  key: keyof EvidenceCapsuleRange,
  value: Nullable<number>
): void {
  if (value != null) {
    target[key] = value
  }
}

function truncate(text: string, maxChars: number): { text: string; truncated: boolean } {
  const limit = Math.max(1, maxChars)
  if (text.length <= limit) {
    return { text, truncated: false }
  }

  return {
    text: `${text.slice(0, limit).trimEnd()}\n[truncated]`,
    truncated: true,
  }
}

function hashText(text: string): string {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function stableStringify(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }

  try {
    return JSON.stringify(sortJsonValue(value), null, 2)
  } catch {
    // arch-guard:silent-catch-ok Stable stringify intentionally falls back to String for non-serializable evidence.
    return String(value)
  }
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue)
  }

  const record = asRecord(value)
  if (!record) {
    return value
  }

  return Object.keys(record)
    .sort()
    .reduce<Record<string, unknown>>((next, key) => {
      next[key] = sortJsonValue(record[key])
      return next
    }, {})
}
