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

function stringifyToolResult(value: unknown): string | null {
  try {
    const serialized = JSON.stringify(value)
    return typeof serialized === 'string' ? serialized : 'null'
  } catch {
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
    return serialized
  }
}

export function serializeToolResultForModel(result: unknown): string {
  return compactToolResult(result, ModelToolResultLimits).serialized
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
