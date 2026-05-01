interface ToolResultCompactionLimits {
  maxSerializedLength: number
  maxStringLength: number
  maxDepth: number
  maxArrayItems: number
}

const ModelToolResultLimits: ToolResultCompactionLimits = {
  maxSerializedLength: 50_000,
  maxStringLength: 1_000,
  maxDepth: 5,
  maxArrayItems: 20,
}

const DisplayToolResultLimits: ToolResultCompactionLimits = {
  maxSerializedLength: 60_000,
  maxStringLength: 1_200,
  maxDepth: 5,
  maxArrayItems: 20,
}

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
    if (key === 'systemToolSuggestion') {
      continue
    }

    record[key] = cloneToolResult(nestedValue, depth + 1, limits)
  }
  return record
}

/**
 * 文件内容、diff 等大字段的 key 集合。
 * 这些字段不受 maxStringLength 限制，只受最终 maxSerializedLength 兜底截断。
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

function compactToolResult(
  result: unknown,
  limits: ToolResultCompactionLimits
): { compacted: unknown; serialized: string } {
  try {
    const cloned = cloneToolResult(result, 0, limits)
    let compacted = trimToolResultStrings(cloned, 0, limits, limits.maxStringLength)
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

    const preview = `${serialized.slice(0, limits.maxSerializedLength)}…`
    return {
      compacted: {
        __truncated: true,
        preview,
      },
      serialized:
        stringifyToolResult({
          __truncated: true,
          preview,
        }) ?? JSON.stringify({ __truncated: true }),
    }
  } catch {
    const fallback = typeof result === 'string' ? result : JSON.stringify(String(result))
    const serialized =
      fallback.length <= limits.maxSerializedLength
        ? fallback
        : `${fallback.slice(0, limits.maxSerializedLength)}…`

    return {
      compacted: deserializeSerializedToolResult(serialized),
      serialized,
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

export function compactToolResultForDisplay(result: unknown): unknown {
  return compactToolResult(result, DisplayToolResultLimits).compacted
}
