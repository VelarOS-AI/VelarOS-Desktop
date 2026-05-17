import { resolveModelContextWindow } from '../constants/chat'

import { countTokensTiktoken, resolveTokenizerEngine } from './tokenizer'

export interface ContextUsageEstimate {
  estimatedTokens: number
  estimatedChars: number
  contextWindow: number
  tokenPercent: number
  payloadPercent: number
  percent: number
}

export interface EstimateContextUsageOptions {
  contextWindow?: LooseOptional<number>
  extraContext?: unknown
  extraEstimatedTokens?: LooseOptional<number>
  extraEstimatedChars?: LooseOptional<number>
}

export const ContextUsageManualCompactionPercent = 50
export const ContextUsageHighWatermarkPercent = ContextUsageManualCompactionPercent
export const ContextUsageCompactionPercent = 90
export const ContextUsagePayloadCompactionChars = 400_000

const ContextUsagePayloadWindowChars = Math.ceil(
  ContextUsagePayloadCompactionChars / (ContextUsageCompactionPercent / 100),
)

const ObjectBoundaryTokenCost = 2
const ArrayBoundaryTokenCost = 2
const PropertyOverheadTokenCost = 1
const MessageBaseTokenCost = 4
const TextPartBaseTokenCost = 3
const FilePartBaseTokenCost = 18
const ToolPartBaseTokenCost = 8
const UnknownCycleTokenCost = 8
const NewlineTokenCost = 0.25
const TabTokenCost = 0.25
const AsciiPunctuationTokenCost = 0.5
const NonAsciiPunctuationTokenCost = 0.75
const EmojiTokenCost = 2
const CjkTokenCost = 1
const OtherUnicodeTokenCost = 1

function summarizeBase64(data: string): string {
  return `[base64 ${Math.ceil((data.length * 3) / 4)} bytes]`
}

function summarizeBinaryValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return summarizeBase64(value)
  }

  if (value instanceof URL) {
    return value.toString()
  }

  if (value instanceof ArrayBuffer) {
    return `[binary ${value.byteLength} bytes]`
  }

  if (ArrayBuffer.isView(value)) {
    return `[binary ${value.byteLength} bytes]`
  }

  return value
}

function sanitizeContextValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeContextValue(entry))
  }

  if (!value || typeof value !== 'object') {
    return value
  }

  if (Reflect.get(value, 'type') === 'image' && Reflect.has(value, 'image')) {
    return {
      ...value,
      image: summarizeBinaryValue(Reflect.get(value, 'image')),
    }
  }

  if (Reflect.get(value, 'type') === 'file' && Reflect.has(value, 'data')) {
    return {
      ...value,
      data: summarizeBinaryValue(Reflect.get(value, 'data')),
    }
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (key === 'imageAttachments' && Array.isArray(entry)) {
        return [
          key,
          entry.map((attachment) =>
            attachment && typeof attachment === 'object'
              ? {
                  ...attachment,
                  data: summarizeBinaryValue(Reflect.get(attachment, 'data')),
                }
              : attachment
          ),
        ]
      }

      return [key, sanitizeContextValue(entry)]
    })
  )
}

function isAsciiWhitespace(charCode: number): boolean {
  return charCode === 0x20 || charCode === 0x09 || charCode === 0x0a || charCode === 0x0d
}

function isAsciiAlphaNumeric(charCode: number): boolean {
  return (
    (charCode >= 0x30 && charCode <= 0x39)
    || (charCode >= 0x41 && charCode <= 0x5a)
    || (charCode >= 0x61 && charCode <= 0x7a)
  )
}

function isAsciiPunctuation(charCode: number): boolean {
  return charCode <= 0x7f && !isAsciiWhitespace(charCode) && !isAsciiAlphaNumeric(charCode)
}

function isCjkCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x3400 && codePoint <= 0x4dbf)
    || (codePoint >= 0x4e00 && codePoint <= 0x9fff)
    || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0x3040 && codePoint <= 0x309f)
    || (codePoint >= 0x30a0 && codePoint <= 0x30ff)
    || (codePoint >= 0xac00 && codePoint <= 0xd7af)
  )
}

function isEmojiCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1f300 && codePoint <= 0x1faff)
    || (codePoint >= 0x2600 && codePoint <= 0x27bf)
  )
}

function isUnicodePunctuation(char: string): boolean {
  return /[\p{P}\p{S}]/u.test(char)
}

function estimateAsciiRunTokens(run: string): number {
  if (!run) {
    return 0
  }

  const segments = run.split(/[^A-Za-z0-9]+/u).filter(Boolean)
  let punctuationCount = 0

  for (let index = 0; index < run.length; index += 1) {
    if (isAsciiPunctuation(run.charCodeAt(index))) {
      punctuationCount += 1
    }
  }

  const alphaNumericTokens = segments.reduce(
    (total, segment) => total + Math.ceil(segment.length / 4),
    0,
  )

  return alphaNumericTokens + (punctuationCount * AsciiPunctuationTokenCost)
}

function looksLikeStructuredText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) {
    return false
  }

  return (
    ((trimmed.startsWith('{') && trimmed.endsWith('}'))
      || (trimmed.startsWith('[') && trimmed.endsWith(']')))
    || /":\s*(?:\[|\{|")/u.test(trimmed)
    || /[{[\]}]/u.test(trimmed) && /:\s*/u.test(trimmed)
  )
}

function estimateStringTokens(text: string): number {
  if (!text) {
    return 0
  }

  let estimated = 0
  let asciiRun = ''

  const flushAsciiRun = (): void => {
    if (!asciiRun) {
      return
    }

    estimated += estimateAsciiRunTokens(asciiRun)
    asciiRun = ''
  }

  for (const char of text) {
    const codePoint = char.codePointAt(0)
    if (typeof codePoint !== 'number') {
      continue
    }

    if (codePoint <= 0x7f) {
      if (isAsciiWhitespace(codePoint)) {
        flushAsciiRun()
        if (char === '\n' || char === '\r') {
          estimated += NewlineTokenCost
        } else if (char === '\t') {
          estimated += TabTokenCost
        }
        continue
      }

      asciiRun += char
      continue
    }

    flushAsciiRun()

    if (isCjkCodePoint(codePoint)) {
      estimated += CjkTokenCost
      continue
    }

    if (isEmojiCodePoint(codePoint)) {
      estimated += EmojiTokenCost
      continue
    }

    estimated += isUnicodePunctuation(char)
      ? NonAsciiPunctuationTokenCost
      : OtherUnicodeTokenCost
  }

  flushAsciiRun()

  const conservativeStructuredEstimate = looksLikeStructuredText(text)
    ? Math.ceil(text.trim().length / 3.5)
    : 0

  return Math.max(1, Math.ceil(Math.max(estimated, conservativeStructuredEstimate)))
}

function isModelMessageLike(value: unknown): value is { role: string; content: unknown } {
  return typeof value === 'object'
    && value != null
    && 'role' in value
    && typeof Reflect.get(value, 'role') === 'string'
    && 'content' in value
}

function estimateEntriesTokens(
  entries: Array<[string, unknown]>,
  seen: Set<object>,
): number {
  return entries.reduce(
    (total, [key, entry]) =>
      total
      + estimateStringTokens(key)
      + PropertyOverheadTokenCost
      + estimateValueTokens(entry, seen),
    ObjectBoundaryTokenCost,
  )
}

function estimateMessageTokens(
  value: { role: string; content: unknown },
  seen: Set<object>,
): number {
  return (
    MessageBaseTokenCost
    + estimateStringTokens(value.role)
    + estimateValueTokens(value.content, seen)
  )
}

function estimateTypedPartTokens(
  value: Record<string, unknown>,
  seen: Set<object>,
): number {
  const type = typeof value.type === 'string' ? value.type : ''
  switch (type) {
    case 'text':
      return (
        TextPartBaseTokenCost
        + estimateStringTokens(String(value.text ?? ''))
        + estimateValueTokens(value.value, seen)
      )
    case 'image':
      return (
        FilePartBaseTokenCost
        + estimateStringTokens(String(value.image ?? ''))
        + estimateStringTokens(String(value.mediaType ?? ''))
      )
    case 'file':
      return (
        FilePartBaseTokenCost
        + estimateStringTokens(String(value.data ?? ''))
        + estimateStringTokens(String(value.mediaType ?? ''))
      )
    case 'tool-call':
      return (
        ToolPartBaseTokenCost
        + estimateStringTokens(String(value.toolName ?? ''))
        + estimateStringTokens(String(value.toolCallId ?? ''))
        + estimateValueTokens(value.input, seen)
      )
    case 'tool-result':
      return (
        ToolPartBaseTokenCost
        + estimateStringTokens(String(value.toolName ?? ''))
        + estimateStringTokens(String(value.toolCallId ?? ''))
        + estimateValueTokens(value.output, seen)
      )
    default:
      return estimateEntriesTokens(Object.entries(value), seen)
  }
}

function estimateValueTokens(value: unknown, seen: Set<object>): number {
  if (typeof value === 'string') {
    return estimateStringTokens(value)
  }

  if (typeof value === 'number') {
    return estimateStringTokens(String(value))
  }

  if (typeof value === 'boolean') {
    return 1
  }

  if (value == null) {
    return 1
  }

  if (value instanceof URL) {
    return estimateStringTokens(value.toString())
  }

  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return estimateStringTokens(String(summarizeBinaryValue(value)))
  }

  if (Array.isArray(value)) {
    return value.reduce(
      (total, entry) => total + estimateValueTokens(entry, seen),
      ArrayBoundaryTokenCost,
    )
  }

  if (typeof value !== 'object') {
    return estimateStringTokens(String(value))
  }

  if (seen.has(value)) {
    return UnknownCycleTokenCost
  }

  seen.add(value)

  if (isModelMessageLike(value)) {
    return estimateMessageTokens(value, seen)
  }

  if ('type' in value && typeof Reflect.get(value, 'type') === 'string') {
    return estimateTypedPartTokens(value, seen)
  }

  return estimateEntriesTokens(Object.entries(value), seen)
}

export function estimateContextUsage(
  model: string,
  systemPrompt: string,
  history: unknown,
  options: EstimateContextUsageOptions = {}
): ContextUsageEstimate {
  const sanitizedHistory = sanitizeContextValue(history)
  const sanitizedExtraContext =
    options.extraContext === undefined ? undefined : sanitizeContextValue(options.extraContext)
  const contextPayload =
    sanitizedExtraContext === undefined
      ? {
          systemPrompt,
          history: sanitizedHistory,
        }
      : {
          systemPrompt,
          history: sanitizedHistory,
          extraContext: sanitizedExtraContext,
        }
  const serializedPayload = JSON.stringify(contextPayload) ?? ''
  const extraEstimatedTokens = Math.max(0, Math.ceil(options.extraEstimatedTokens ?? 0))
  const extraEstimatedChars = Math.max(0, Math.ceil(options.extraEstimatedChars ?? 0))
  const estimatedChars = serializedPayload.length + extraEstimatedChars
  const engine = resolveTokenizerEngine()
  let estimatedTokens = 0

  try {
    if (engine === 'tiktoken') {
      // 直接在序列化后的 JSON 上跑 BPE：包含了 role/content/tool-call 等 JSON 包装的真实 token 成本，
      // 与上游 AI provider 计费口径最接近；不再额外加 MessageBase/PartBase 这类启发式常量。
      estimatedTokens = Math.max(1, countTokensTiktoken(serializedPayload) + extraEstimatedTokens)
    } else {
      estimatedTokens = Math.max(
        1,
        Math.ceil(
          estimateValueTokens(contextPayload, new Set<object>()) + extraEstimatedTokens
        ),
      )
    }
  } catch {
    // arch-guard:silent-catch-ok Token estimation falls back to a deterministic char heuristic.
    estimatedTokens = Math.ceil(estimatedChars / 4)
  }

  const contextWindow =
    typeof options.contextWindow === 'number' && Number.isFinite(options.contextWindow)
      ? Math.max(1, Math.floor(options.contextWindow))
      : resolveModelContextWindow(model)
  const tokenPercent = Number(((estimatedTokens / contextWindow) * 100).toFixed(2))
  const payloadPercent = Number(
    ((estimatedChars / ContextUsagePayloadWindowChars) * 100).toFixed(2)
  )

  return {
    estimatedTokens,
    estimatedChars,
    contextWindow,
    tokenPercent,
    payloadPercent,
    percent: Math.max(tokenPercent, payloadPercent),
  }
}
