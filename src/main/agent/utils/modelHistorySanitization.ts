import type { ModelMessage, ToolCallPart, ToolResultPart } from 'ai'
import {
  compactToolInputForModel,
  deserializeSerializedToolResult,
  ModelToolResultMaxSerializedLength,
  serializeToolResultForModel,
} from '@shared/utils/toolResultSerialization'

interface ModelHistorySanitizationResult {
  history: ModelMessage[]
  changedMessages: number
}

interface ModelMessageSanitizationResult {
  message: ModelMessage
  changed: boolean
}

interface ToolResultReference {
  messageIndex: number
  partIndex: number
  value: string
}

interface AggregateToolResultBudgetResult {
  history: ModelMessage[]
  changedMessages: number
}

/**
 * 历史工具结果总预算上限。
 *
 * 设计逻辑：
 * - 当前轮（最近 MinRecentToolResultsToProtect 条）始终豁免，不受此预算截断。
 * - 超出预算的历史结果才被压缩成 {__truncated, originalLength} 摘要。
 * - 调大此值可让历史保留更多细节，但会消耗更多 context window token。
 * 280_000 约对应 70K tokens，适合 200K context 模型（留余量给系统提示+当前回复）。
 */
const MaxModelHistoryToolResultsSerializedLength = 280_000

/**
 * 当前轮最近 N 条工具结果强制豁免 aggregate budget 截断。
 * 无论 budget 多紧张，最新的这几条结果都保持完整，确保 Agent 能看到刚执行的工具输出。
 */
const MinRecentToolResultsToProtect = 20
const HistoricalImagePlaceholder = '[historical image omitted before provider replay]'
const HistoricalFilePlaceholder = '[historical file omitted before provider replay]'
const EmptyResponseReplayPrefixes = [
  '模型返回了空响应。',
  'Model returned an empty response.',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function stringifyForComparison(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'undefined'
  } catch {
    return String(value)
  }
}

function hasSameProviderPayload(left: unknown, right: unknown): boolean {
  return stringifyForComparison(left) === stringifyForComparison(right)
}

function readToolInputRecord(input: unknown): Record<string, unknown> {
  return isRecord(input) ? input : { input }
}

function collapseRepeatedSequence<T>(
  values: T[],
  isEqual: (left: T, right: T) => boolean
): T[] {
  if (values.length < 2) {
    return values
  }

  for (let length = 1; length <= Math.floor(values.length / 2); length += 1) {
    if (values.length % length !== 0) {
      continue
    }

    let repeated = true
    for (let index = length; index < values.length; index += 1) {
      if (!isEqual(values[index], values[index % length])) {
        repeated = false
        break
      }
    }

    if (repeated) {
      return values.slice(0, length)
    }
  }

  return values
}

function isDisplayOnlyEmptyResponseText(text: string): boolean {
  const trimmed = text.trim()
  return EmptyResponseReplayPrefixes.some((prefix) => trimmed.startsWith(prefix))
}

function readTextLikePart(part: unknown): string | null {
  if (!isRecord(part)) {
    return null
  }

  const type = part.type
  if ((type === 'text' || type === 'reasoning') && typeof part.text === 'string') {
    return part.text
  }

  if (type === 'thinking' && typeof part.thinking === 'string') {
    return part.thinking
  }

  return null
}

function isToolCallLikePart(part: unknown): boolean {
  return (
    isRecord(part) &&
    (part.type === 'tool-call' || part.type === 'toolCall') &&
    (typeof part.toolCallId === 'string' || typeof part.id === 'string') &&
    (typeof part.toolName === 'string' || typeof part.name === 'string')
  )
}

function hasEffectiveAssistantPart(part: unknown): boolean {
  const text = readTextLikePart(part)
  if (typeof text === 'string' && text.trim()) {
    return true
  }

  return isToolCallLikePart(part)
}

function isTextOnlyAssistantContent(content: unknown[]): boolean {
  return content.every((part) => readTextLikePart(part) !== null)
}

function extractTextOnlyAssistantContent(content: unknown[]): string {
  return content
    .map((part) => readTextLikePart(part))
    .filter((text): text is string => typeof text === 'string')
    .join('\n')
}

export function isReplayUnsafeAssistantMessage(message: ModelMessage): boolean {
  if (message.role !== 'assistant') {
    return false
  }

  const stopReason = isRecord(message) ? Reflect.get(message, 'stopReason') : null
  if (stopReason === 'error' || stopReason === 'aborted') {
    return true
  }

  const content = message.content
  if (typeof content === 'string') {
    const text = content.trim()
    return !text || isDisplayOnlyEmptyResponseText(text)
  }

  if (!Array.isArray(content) || !content.length) {
    return true
  }

  if (
    isTextOnlyAssistantContent(content) &&
    isDisplayOnlyEmptyResponseText(extractTextOnlyAssistantContent(content))
  ) {
    return true
  }

  return !content.some((part) => hasEffectiveAssistantPart(part))
}

function isHistoricalBinaryPart(part: unknown): boolean {
  return isRecord(part) && (part.type === 'image' || part.type === 'file')
}

function buildHistoricalBinaryPlaceholder(part: unknown): { type: 'text'; text: string } {
  const type = isRecord(part) ? part.type : null
  return {
    type: 'text',
    text: type === 'file' ? HistoricalFilePlaceholder : HistoricalImagePlaceholder,
  }
}

function pruneHistoricalBinaryContent(content: unknown[]): {
  content: unknown[]
  changed: boolean
} {
  let changed = false
  const pruned: unknown[] = []
  let previousPlaceholderText: string | null = null

  content.forEach((part) => {
    if (!isHistoricalBinaryPart(part)) {
      pruned.push(part)
      previousPlaceholderText = null
      return
    }

    changed = true
    const placeholder = buildHistoricalBinaryPlaceholder(part)
    if (previousPlaceholderText !== placeholder.text) {
      pruned.push(placeholder)
      previousPlaceholderText = placeholder.text
    }
  })

  return { content: pruned, changed }
}

function pruneHistoricalBinaryPartsForProvider(
  history: ModelMessage[]
): ModelHistorySanitizationResult {
  let currentTurnStart = -1
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]?.role === 'user') {
      currentTurnStart = index
      break
    }
  }

  if (currentTurnStart < 0) {
    return { history, changedMessages: 0 }
  }

  let lastAssistantBeforeTurn = -1
  for (let index = currentTurnStart - 1; index >= 0; index -= 1) {
    if (history[index]?.role === 'assistant') {
      lastAssistantBeforeTurn = index
      break
    }
  }

  if (lastAssistantBeforeTurn < 0) {
    return { history, changedMessages: 0 }
  }

  let nextHistory: ModelMessage[] | null = null
  let changedMessages = 0

  for (let index = 0; index < lastAssistantBeforeTurn; index += 1) {
    const message = history[index]
    if (message.role !== 'user' || !Array.isArray(message.content)) {
      continue
    }

    const result = pruneHistoricalBinaryContent(message.content)
    if (!result.changed) {
      continue
    }

    nextHistory ??= history.slice()
    nextHistory[index] = {
      ...message,
      content: result.content as ModelMessage['content'],
    } as ModelMessage
    changedMessages += 1
  }

  return {
    history: nextHistory ?? history,
    changedMessages,
  }
}

function sanitizeToolCallPart(part: ToolCallPart): { part: ToolCallPart; changed: boolean } {
  const input = readToolInputRecord(part.input)
  const compactedInput = compactToolInputForModel(input)
  const changed = !hasSameProviderPayload(part.input, compactedInput)

  return {
    part: changed ? { ...part, input: compactedInput } : part,
    changed,
  }
}

function compactToolResultOutputValue(value: string): string {
  if (value.length <= ModelToolResultMaxSerializedLength) {
    return value
  }

  return serializeToolResultForModel(deserializeSerializedToolResult(value))
}

function buildHistoryBudgetToolResultSummary(value: string): string {
  return JSON.stringify({
    __truncated: true,
    originalLength: value.length,
  })
}

function readTextToolResultValue(part: unknown): string | null {
  if (!isRecord(part) || part.type !== 'tool-result' || !isRecord(part.output)) {
    return null
  }

  const outputType = part.output.type
  const outputValue = part.output.value
  if (
    (outputType !== 'text' && outputType !== 'error-text') ||
    typeof outputValue !== 'string'
  ) {
    return null
  }

  return outputValue
}

function collectToolResultReferences(history: ModelMessage[]): ToolResultReference[] {
  const references: ToolResultReference[] = []

  history.forEach((message, messageIndex) => {
    if (!Array.isArray(message.content)) {
      return
    }

    message.content.forEach((part, partIndex) => {
      const value = readTextToolResultValue(part)
      if (value === null) {
        return
      }

      references.push({ messageIndex, partIndex, value })
    })
  })

  return references
}

function isAlreadyTruncatedSummary(value: string): boolean {
  try {
    const parsed = JSON.parse(value)
    return !!parsed && typeof parsed === 'object' && parsed.__truncated === true
  } catch {
    return false
  }
}

function enforceAggregateToolResultBudget(
  history: ModelMessage[]
): AggregateToolResultBudgetResult {
  const references = collectToolResultReferences(history)
  if (!references.length) {
    return { history, changedMessages: 0 }
  }

  // 最近 MinRecentToolResultsToProtect 条结果强制豁免，确保当前轮工具输出始终可见。
  const protectedCount = Math.min(MinRecentToolResultsToProtect, references.length)
  const protectedIndexes = new Set(
    references.slice(references.length - protectedCount).map((_, i) => references.length - protectedCount + i)
  )

  let usedSerializedLength = 0
  const replacements = new Map<string, string>()

  // 先把受保护的条目计入 budget（不压缩），再从最旧的开始压缩超出部分。
  for (let index = references.length - 1; index >= 0; index -= 1) {
    const reference = references[index]

    // 受保护的最近结果：始终保留，直接计入 budget
    if (protectedIndexes.has(index)) {
      usedSerializedLength += reference.value.length
      continue
    }

    // 已经是截断摘要的旧结果：按摘要实际长度计入，不重复压缩
    if (isAlreadyTruncatedSummary(reference.value)) {
      usedSerializedLength += reference.value.length
      continue
    }

    if (
      usedSerializedLength + reference.value.length <=
      MaxModelHistoryToolResultsSerializedLength
    ) {
      usedSerializedLength += reference.value.length
      continue
    }

    const replacement = buildHistoryBudgetToolResultSummary(reference.value)
    usedSerializedLength += replacement.length
    replacements.set(`${reference.messageIndex}:${reference.partIndex}`, replacement)
  }

  if (!replacements.size) {
    return { history, changedMessages: 0 }
  }

  let changedMessages = 0
  const nextHistory = history.map((message, messageIndex) => {
    if (!Array.isArray(message.content)) {
      return message
    }

    let changed = false
    const nextContent = message.content.map((part, partIndex) => {
      const replacement = replacements.get(`${messageIndex}:${partIndex}`)
      const partRecord = isRecord(part) ? part : null
      const outputValue = partRecord ? Reflect.get(partRecord, 'output') : null
      const outputRecord = isRecord(outputValue) ? outputValue : null
      if (!replacement || !partRecord || !outputRecord) {
        return part
      }

      changed = true
      return {
        ...partRecord,
        output: {
          ...outputRecord,
          value: replacement,
        },
      }
    })

    if (!changed) {
      return message
    }

    changedMessages += 1
    return {
      ...message,
      content: nextContent as ModelMessage['content'],
    } as ModelMessage
  })

  return {
    history: nextHistory,
    changedMessages,
  }
}

function sanitizeToolResultPart(part: ToolResultPart): {
  part: ToolResultPart
  changed: boolean
} {
  const output = part.output
  if (!isRecord(output)) {
    return { part, changed: false }
  }

  const outputRecord = output as Record<string, unknown>
  const outputType = outputRecord.type
  const outputValue = outputRecord.value
  if (
    (outputType !== 'text' && outputType !== 'error-text') ||
    typeof outputValue !== 'string'
  ) {
    return { part, changed: false }
  }

  const compactedValue = compactToolResultOutputValue(outputValue)
  if (compactedValue === outputValue) {
    return { part, changed: false }
  }

  return {
    part: {
      ...part,
      output: {
        ...outputRecord,
        value: compactedValue,
      },
    } as ToolResultPart,
    changed: true,
  }
}

function sanitizeModelContentArray(content: unknown[]): {
  content: unknown[]
  changed: boolean
} {
  let changed = false
  const sanitized = content.map((part) => {
    if (!isRecord(part)) {
      return part
    }

    if (part.type === 'tool-call') {
      const result = sanitizeToolCallPart(part as unknown as ToolCallPart)
      changed = changed || result.changed
      return result.part
    }

    if (part.type === 'tool-result') {
      const result = sanitizeToolResultPart(part as unknown as ToolResultPart)
      changed = changed || result.changed
      return result.part
    }

    return part
  })

  const deduped = dedupeRepeatedModelContentParts(sanitized)
  changed = changed || deduped.changed

  return { content: deduped.content, changed }
}

function getToolPartKey(part: unknown): string | null {
  if (!isRecord(part)) {
    return null
  }

  if (part.type !== 'tool-call' && part.type !== 'tool-result') {
    return null
  }

  return typeof part.toolCallId === 'string' ? `${part.type}:${part.toolCallId}` : null
}

function isTextPart(part: unknown): part is { type: 'text'; text: string } {
  return isRecord(part) && part.type === 'text' && typeof part.text === 'string'
}

function dedupeRepeatedTextParts(content: unknown[]): {
  content: unknown[]
  changed: boolean
} {
  const textPartIndexes = content
    .map((part, index) => (isTextPart(part) ? index : -1))
    .filter((index) => index >= 0)
  if (textPartIndexes.length < 2) {
    return { content, changed: false }
  }

  const textParts = textPartIndexes.map((index) => content[index] as { type: 'text'; text: string })
  const collapsed = collapseRepeatedSequence(textParts, (left, right) => left.text === right.text)
  if (collapsed.length === textParts.length) {
    return { content, changed: false }
  }

  const keptTextIndexes = new Set(textPartIndexes.slice(0, collapsed.length))
  return {
    content: content.filter((part, index) => !isTextPart(part) || keptTextIndexes.has(index)),
    changed: true,
  }
}

function dedupeToolParts(content: unknown[]): {
  content: unknown[]
  changed: boolean
} {
  const deduped: unknown[] = []
  const seenIndexes = new Map<string, number>()
  let changed = false

  content.forEach((part) => {
    const toolPartKey = getToolPartKey(part)
    if (!toolPartKey) {
      deduped.push(part)
      return
    }

    const existingIndex = seenIndexes.get(toolPartKey)
    if (typeof existingIndex === 'number') {
      deduped[existingIndex] = part
      changed = true
      return
    }

    seenIndexes.set(toolPartKey, deduped.length)
    deduped.push(part)
  })

  return { content: deduped, changed }
}

function dedupeRepeatedModelContentParts(content: unknown[]): {
  content: unknown[]
  changed: boolean
} {
  const textResult = dedupeRepeatedTextParts(content)
  const toolResult = dedupeToolParts(textResult.content)

  return {
    content: toolResult.content,
    changed: textResult.changed || toolResult.changed,
  }
}

export function sanitizeModelMessageForProvider(
  message: ModelMessage
): ModelMessageSanitizationResult {
  if (!Array.isArray(message.content)) {
    return { message, changed: false }
  }

  const result = sanitizeModelContentArray(message.content)
  if (!result.changed) {
    return { message, changed: false }
  }

  return {
    message: {
      ...message,
      content: result.content as ModelMessage['content'],
    } as ModelMessage,
    changed: true,
  }
}

export function sanitizeModelHistoryForProvider(
  history: ModelMessage[]
): ModelHistorySanitizationResult {
  let changedMessages = 0
  const prunedHistory = pruneHistoricalBinaryPartsForProvider(history)
  changedMessages += prunedHistory.changedMessages

  const sanitizedHistory = prunedHistory.history.map((message) => {
    const result = sanitizeModelMessageForProvider(message)
    if (result.changed) {
      changedMessages += 1
    }
    return result.message
  })
  const aggregateBudget = enforceAggregateToolResultBudget(
    changedMessages > 0 ? sanitizedHistory : history
  )

  return {
    history:
      changedMessages > 0 || aggregateBudget.changedMessages > 0
        ? aggregateBudget.history
        : history,
    changedMessages: changedMessages + aggregateBudget.changedMessages,
  }
}
