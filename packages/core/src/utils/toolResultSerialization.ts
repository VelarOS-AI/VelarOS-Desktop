import { mapDefined } from './mapDefined'

interface ToolResultCompactionLimits {
  maxSerializedLength: number
  maxStringLength: number
  maxDepth: number
  maxArrayItems: number
  preserveLargeContent: boolean
}

export const ModelToolResultMaxSerializedLength = 8_000

const ModelToolResultLimits: ToolResultCompactionLimits = {
  maxSerializedLength: ModelToolResultMaxSerializedLength,
  maxStringLength: 700,
  maxDepth: 4,
  maxArrayItems: 12,
  preserveLargeContent: false,
}

const DisplayToolResultLimits: ToolResultCompactionLimits = {
  maxSerializedLength: 60_000,
  maxStringLength: 1_200,
  maxDepth: 5,
  maxArrayItems: 20,
  preserveLargeContent: true,
}

const ModelToolInputLimits: ToolResultCompactionLimits = {
  maxSerializedLength: 12_000,
  maxStringLength: 900,
  maxDepth: 4,
  maxArrayItems: 12,
  preserveLargeContent: false,
}

const LargeToolInputFieldThreshold = 240

const LARGE_TOOL_INPUT_KEYS = new Set([
  'content',
  'data',
  'image',
  'base64',
  'latexSource',
  'widget_code',
  'html',
  'svg',
  'source',
  'newContent',
  'replacement',
  'replace',
])

function cloneToolResult(
  value: unknown,
  depth: number,
  limits: ToolResultCompactionLimits
): unknown {
  if (depth > limits.maxDepth) {
    return '[Depth limit reached]'
  }

  if (value == null || typeof value !== 'object') {
    return value
  }

  if (Array.isArray(value)) {
    const items = value
      .slice(0, limits.maxArrayItems)
      .map((item) => cloneToolResult(item, depth + 1, limits))

    if (value.length > limits.maxArrayItems) {
      items.push({
        __truncatedItems: value.length - limits.maxArrayItems,
      })
    }

    return items
  }

  const record: Record<string, unknown> = {}
  for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
    if (
      key === 'systemToolSuggestion' ||
      key === 'capabilityAutoApprovalNotice' ||
      key === 'workspaceSwitchSuggestion' ||
      key === 'workspaceAutoApprovalNotice'
    ) {
      continue
    }

    record[key] = cloneToolResult(nestedValue, depth + 1, limits)
  }
  return record
}

/**
 * 文件内容、diff 等大字段的 key 集合。
 * 展示侧保留这些字段的细节，模型侧仍会按预算压缩，避免工具结果撑爆上下文。
 */
const LARGE_CONTENT_KEYS = new Set([
  'content',
  'diff',
  'stdout',
  'stderr',
  'excerpt',
  'preview',
  'matchedContent',
  'replacement',
  'widget_code',
  'patch',
  'newContent',
  'body',
])

function trimToolResultStrings(
  value: unknown,
  depth: number,
  limits: ToolResultCompactionLimits,
  maxStringLength: number,
  parentKey?: string,
  preserveLargeContent = true
): unknown {
  if (depth > limits.maxDepth) {
    return value
  }

  if (typeof value === 'string') {
    // 大内容字段豁免 maxStringLength，不在此处截断
    if (preserveLargeContent && parentKey && LARGE_CONTENT_KEYS.has(parentKey)) {
      return value
    }
    return value.length > maxStringLength ? `${value.slice(0, maxStringLength)}…` : value
  }

  if (value == null || typeof value !== 'object') {
    return value
  }

  if (Array.isArray(value)) {
    return value.map((item) =>
      trimToolResultStrings(
        item,
        depth + 1,
        limits,
        maxStringLength,
        undefined,
        preserveLargeContent
      )
    )
  }

  const record: Record<string, unknown> = {}
  for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
    record[key] = trimToolResultStrings(
      nestedValue,
      depth + 1,
      limits,
      maxStringLength,
      key,
      preserveLargeContent
    )
  }
  return record
}

function stringifyToolResult(value: unknown): Nullable<string> {
  try {
    const serialized = JSON.stringify(value)
    return typeof serialized === 'string' ? serialized : 'null'
  } catch {
    // arch-guard:silent-catch-ok Serialization fallback is represented by null for callers to handle.
    return null
  }
}

function looksLikeBinaryPayload(value: string): boolean {
  if (value.startsWith('data:')) {
    return true
  }

  return value.length > 2_000 && /^[A-Za-z0-9+/=\s]+$/.test(value)
}

function summarizeToolInputString(value: string, key: string | undefined): string {
  const field = key ? `"${key}"` : 'string'
  const preview = value.slice(0, 160).replaceAll(/\s+/g, ' ').trim()

  return preview
    ? `[omitted ${value.length} chars from ${field}; preview: ${preview}…]`
    : `[omitted ${value.length} chars from ${field}]`
}

function buildTruncatedToolResult(
  serialized: string,
  maxSerializedLength: number
): { compacted: unknown; serialized: string } {
  let previewLength = Math.max(0, maxSerializedLength - 160)

  while (previewLength >= 0) {
    const compacted = {
      __truncated: true,
      originalLength: serialized.length,
      preview:
        serialized.length > previewLength ? `${serialized.slice(0, previewLength)}…` : serialized,
    }
    const nextSerialized = stringifyToolResult(compacted)
    if (nextSerialized && nextSerialized.length <= maxSerializedLength) {
      return { compacted, serialized: nextSerialized }
    }

    if (previewLength === 0) {
      break
    }

    const overflow = nextSerialized
      ? nextSerialized.length - maxSerializedLength
      : maxSerializedLength
    previewLength = Math.max(0, previewLength - Math.max(overflow, 128))
  }

  const compacted = {
    __truncated: true,
    originalLength: serialized.length,
  }
  const nextSerialized = stringifyToolResult(compacted) ?? '{"__truncated":true}'

  if (nextSerialized.length <= maxSerializedLength) {
    return { compacted, serialized: nextSerialized }
  }

  return {
    compacted: { __truncated: true },
    serialized: '{"__truncated":true}',
  }
}

function compactToolInputValue(value: unknown, depth: number, parentKey?: string): unknown {
  if (depth > ModelToolInputLimits.maxDepth) {
    return '[Depth limit reached]'
  }

  if (typeof value === 'string') {
    const isLikelyLargeToolField =
      !!parentKey &&
      LARGE_TOOL_INPUT_KEYS.has(parentKey) &&
      value.length > LargeToolInputFieldThreshold

    if (
      value.length > ModelToolInputLimits.maxStringLength ||
      isLikelyLargeToolField ||
      looksLikeBinaryPayload(value)
    ) {
      return summarizeToolInputString(value, parentKey)
    }

    return value
  }

  if (value == null || typeof value !== 'object') {
    return value
  }

  if (value instanceof ArrayBuffer) {
    return `[omitted binary ArrayBuffer: ${value.byteLength} bytes]`
  }

  if (ArrayBuffer.isView(value)) {
    return `[omitted binary ${value.constructor.name}: ${value.byteLength} bytes]`
  }

  if (Array.isArray(value)) {
    const items = value
      .slice(0, ModelToolInputLimits.maxArrayItems)
      .map((item) => compactToolInputValue(item, depth + 1))

    if (value.length > ModelToolInputLimits.maxArrayItems) {
      items.push({
        __truncatedItems: value.length - ModelToolInputLimits.maxArrayItems,
      })
    }

    return items
  }

  const constructorName = value.constructor?.name
  if (constructorName && constructorName !== 'Object') {
    return `[omitted unsupported object: ${constructorName}]`
  }

  const record: Record<string, unknown> = {}
  for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
    record[key] = compactToolInputValue(nestedValue, depth + 1, key)
  }
  return record
}

function compactToolResult(
  result: unknown,
  limits: ToolResultCompactionLimits
): { compacted: unknown; serialized: string } {
  try {
    const cloned = cloneToolResult(result, 0, limits)
    let compacted = trimToolResultStrings(
      cloned,
      0,
      limits,
      limits.maxStringLength,
      undefined,
      limits.preserveLargeContent
    )
    let serialized = stringifyToolResult(compacted)

    if (!serialized) {
      throw new Error('Tool result serialization failed')
    }

    if (serialized.length <= limits.maxSerializedLength) {
      return { compacted, serialized }
    }

    let nextMaxStringLength = Math.max(limits.maxStringLength, limits.maxSerializedLength)
    while (serialized.length > limits.maxSerializedLength && nextMaxStringLength > 96) {
      nextMaxStringLength = Math.max(96, Math.floor(nextMaxStringLength / 2))
      compacted = trimToolResultStrings(cloned, 0, limits, nextMaxStringLength, undefined, false)
      serialized = stringifyToolResult(compacted) ?? serialized
    }

    if (serialized.length <= limits.maxSerializedLength) {
      return { compacted, serialized }
    }

    return buildTruncatedToolResult(serialized, limits.maxSerializedLength)
  } catch {
    // arch-guard:silent-catch-ok Tool result compaction falls back to String(result) below.
    const fallback = typeof result === 'string' ? result : JSON.stringify(String(result))
    if (fallback.length > limits.maxSerializedLength) {
      return buildTruncatedToolResult(fallback, limits.maxSerializedLength)
    }

    return {
      compacted: deserializeSerializedToolResult(fallback),
      serialized: fallback,
    }
  }
}

export function deserializeSerializedToolResult(serialized: string): unknown {
  try {
    return JSON.parse(serialized)
  } catch {
    // arch-guard:silent-catch-ok Plain strings are valid serialized tool results.
    return serialized
  }
}

/**
 * 计算 read_file 内容预算：保留其他字段 JSON 封装后，留给 content 的字符数上限。
 * 根据 maxSerializedLength 动态调整，确保 content 预算与实际序列化上限一致。
 */
function calcReadFileContentBudget(maxSerializedLength: number): number {
  return Math.max(maxSerializedLength - 1_500, 1_000)
}

/**
 * 检测并修正 read_file 类型结果的元数据。
 *
 * 问题根因：工具返回 truncated:false + hasMore:false （文件实际已读完整），
 * 但序列化层把 content 截断成 700 字符后模型看到的 truncated 仍是 false，序列化层撥谎了元数据。
 * 修复：如果 content 超出模型内容预算，按完整行截断并同步更新 truncated / hasMore / returnedChars / nextStartLine。
 */
function fixReadFileMetadata(result: unknown, contentBudget: number): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return result
  }
  const r = result as Record<string, unknown>
  if (typeof r['content'] !== 'string' || typeof r['totalLines'] !== 'number') {
    return result
  }
  const content = r['content']
  if (content.length <= contentBudget) {
    return result
  }

  // 按完整行截断，避免在行中间切断。
  const lines = content.split('\n')
  let budget = contentBudget
  let keptLines = 0
  for (const line of lines) {
    if (budget - line.length - 1 < 0) break
    budget -= line.length + 1
    keptLines++
  }
  keptLines = Math.max(keptLines, 1)

  const truncatedContent = lines.slice(0, keptLines).join('\n')
  const startLine = typeof r['startLine'] === 'number' ? r['startLine'] : 1
  const nextStartLine = startLine + keptLines

  return {
    ...r,
    content: truncatedContent,
    truncated: true,
    hasMore: true,
    returnedChars: truncatedContent.length,
    nextStartLine,
  }
}

/**
 * 对 read_files 批量结果的 files 数组递归应用 fixReadFileMetadata。
 */
function fixReadFilesMetadata(result: unknown, contentBudget: number): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return result
  }
  const r = result as Record<string, unknown>
  if (!Array.isArray(r['files'])) {
    return result
  }
  return { ...r, files: r['files'].map((f) => fixReadFileMetadata(f, contentBudget)) }
}

/**
 * 工具序列化提示：允许调用方传入工具输入参数中的大内容上限，
 * 序列化层据此动态放大 maxSerializedLength 并豁免大内容字段的字符串长度截断。
 */
export interface SerializationHints {
  /**
   * run_command 的 maxOutputChars 参数；指定后序列化上限动态扩展到该值加 JSON 封装开销。
   */
  maxOutputChars?: number
  /**
   * read_file / velaros_workspace_read 的 maxChars 或 maxBytes；指定后内容预算随之扩展。
   */
  maxChars?: number
}

export function extractSerializationHintsFromToolInput(
  toolInput?: unknown
): SerializationHints | undefined {
  if (!toolInput || typeof toolInput !== 'object' || Array.isArray(toolInput)) {
    return undefined
  }

  const input = toolInput as Record<string, unknown>
  const maxOutputChars = typeof input.maxOutputChars === 'number' ? input.maxOutputChars : undefined
  const maxChars =
    typeof input.maxChars === 'number'
      ? input.maxChars
      : typeof input.maxBytes === 'number'
        ? input.maxBytes
        : undefined

  if (isPresent(maxOutputChars)) {
    return { maxOutputChars }
  }

  return mapDefined(maxChars, (n) => ({ maxChars: n }))
}

/**
 * 根据序列化提示计算实际使用的 limits。
 *
 * 逻辑：
 * - 若调用方传入 maxOutputChars 或 maxChars，则内容预算 = max(8000, hintValue + 2000)。
 * - 保留 maxStringLength 仅针对非大内容字段；大内容字段（content/stdout/stderr 等）
 *   通过 preserveLargeContent=true 豁免，仅受 maxSerializedLength 兜底控制。
 */
function buildModelLimitsWithHints(hints?: SerializationHints): ToolResultCompactionLimits {
  const hintValue = hints?.maxOutputChars ?? hints?.maxChars
  if (!hintValue || hintValue <= ModelToolResultMaxSerializedLength) {
    // 无 hints 或 hints 值不大于默认上限时，启用 preserveLargeContent
    // 避免 content/stdout 被 maxStringLength=700 截断（仍受 maxSerializedLength=8000 兜底）
    return {
      ...ModelToolResultLimits,
      preserveLargeContent: true,
    }
  }
  // 有效 hints：按 hintValue + 2000 字节 JSON 封装开销动态扩展
  const dynamicMax = hintValue + 2_000
  return {
    ...ModelToolResultLimits,
    maxSerializedLength: dynamicMax,
    preserveLargeContent: true,
  }
}

export function serializeToolResultForModel(result: unknown, hints?: SerializationHints): string {
  // 先修正 read_file / velaros_workspace_read / read_files 等结果的元数据，再进行通用压缩序列化。
  const limits = buildModelLimitsWithHints(hints)
  const contentBudget = calcReadFileContentBudget(limits.maxSerializedLength)
  const preprocessed = fixReadFilesMetadata(fixReadFileMetadata(result, contentBudget), contentBudget)
  return compactToolResult(preprocessed, limits).serialized
}

export function compactToolInputForModel(input: Record<string, unknown>): Record<string, unknown> {
  const compacted = compactToolInputValue(input, 0)
  const record =
    compacted && typeof compacted === 'object' && !Array.isArray(compacted)
      ? (compacted as Record<string, unknown>)
      : { input: compacted }
  const serialized = stringifyToolResult(record)

  if (!serialized || serialized.length <= ModelToolInputLimits.maxSerializedLength) {
    return record
  }

  return {
    __truncated: true,
    preview: serialized.slice(0, ModelToolInputLimits.maxSerializedLength),
  }
}

export function compactToolResultForDisplay(result: unknown): unknown {
  return compactToolResult(result, DisplayToolResultLimits).compacted
}
