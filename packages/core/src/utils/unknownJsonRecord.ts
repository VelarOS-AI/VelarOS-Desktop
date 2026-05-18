/**
 * 将 `unknown`/JSON 载荷收敛为普通 record，并安全读取原始字段。
 * 导入本模块会加载 core 的 String 扩展（供 `trimmed.isBlank` 等使用）。
 */
import '../extensions'

/** 非 null 的纯对象（不含数组），形如 `{ ... }` 时为 true。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return isRecord(value) ? value : null
}

/** 别名，语义同 {@link asRecord}。 */
export { asRecord as readRecord }

/** 裁剪后非空字符串；缺失、非 string、或裁剪后为空白时返回 null。 */
export function readString(record: LooseOptional<Record<string, unknown>>, key: string): Nullable<string> {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key]).trim()
  return value.isBlank ? null : value
}

/**
 * 依据裁剪后的内容判断是否非空字符串；保留返回值两侧的原始空白。
 */
export function readStringPreserveOuterWhitespace(
  record: LooseOptional<Record<string, unknown>>,
  key: string,
): Nullable<string> {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key])
  return value.trim().isBlank ? null : value
}

/** 读取 JSON 字符串叶子：trim，并用 `isBlank` 丢弃空白。 */
export function readStringScalar(value: unknown): Nullable<string> {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.isBlank ? null : trimmed
}

/** 非 string → `''`；string → trim（可能为空串）。 */
export function coerceTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function readNumber(record: LooseOptional<Record<string, unknown>>, key: string): Nullable<number> {
  return record && typeof record[key] === 'number' && Number.isFinite(record[key]) ? record[key] : null
}

/** 读取有限数字叶子。 */
export function readNumberScalar(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function readBoolean(record: LooseOptional<Record<string, unknown>>, key: string): Nullable<boolean> {
  return record && typeof record[key] === 'boolean' ? record[key] : null
}

export function readBooleanScalar(value: unknown): Nullable<boolean> {
  return typeof value === 'boolean' ? value : null
}

export function peekLooseString(
  record: LooseOptional<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = record?.[key]
  return typeof value === 'string' ? value : undefined
}

export function peekLooseBoolean(
  record: LooseOptional<Record<string, unknown>>,
  key: string,
): boolean | undefined {
  const value = record?.[key]
  return typeof value === 'boolean' ? value : undefined
}

export function readStringArray(record: LooseOptional<Record<string, unknown>>, key: string): string[] {
  if (!record || !Array.isArray(record[key])) {
    return []
  }

  return (record[key] as unknown[])
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => !value.isBlank)
}

/** 每个元素若为 string 则保留（不做 trim / 空白过滤）。 */
export function normalizeUnknownStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

export function readRecordsArray(
  record: LooseOptional<Record<string, unknown>>,
  key: string,
): Array<Record<string, unknown>> {
  if (!record || !Array.isArray(record[key])) {
    return []
  }

  return (record[key] as unknown[]).flatMap((item) => {
    const itemRecord = asRecord(item)
    return itemRecord ? [itemRecord] : []
  })
}
