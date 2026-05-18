import type { TextStreamPart, ToolSet } from 'ai'

import type {
  StreamDiagnostics,
  StreamDiagnosticsSummary,
  StreamRawChunkDiagnostic,
} from './types'

const MaxRawDiagnosticSamples = 8

class StreamDiagnosticRecorder {
  public createStreamDiagnostics(): StreamDiagnostics {
    return {
      totalChunks: 0,
      partTypes: {},
      textDeltaChars: 0,
      reasoningDeltaChars: 0,
      rawVisibleChars: 0,
      rawReasoningChars: 0,
      toolCallCount: 0,
      finishReasons: [],
      rawFinishReasons: [],
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      reasoningTokens: null,
      cachedInputTokens: null,
      costUsd: null,
      rawSamples: [],
    }
  }

  public recordStreamPartDiagnostics(diagnostics: StreamDiagnostics, part: TextStreamPart<ToolSet>): void {
    diagnostics.totalChunks += 1
    diagnostics.partTypes[part.type] = (diagnostics.partTypes[part.type] ?? 0) + 1

    if (part.type === 'text-delta') {
      diagnostics.textDeltaChars += part.text.length
      return
    }

    if (part.type === 'reasoning-delta') {
      diagnostics.reasoningDeltaChars += part.text.length
      return
    }

    if (part.type === 'finish') {
      this.recordFinishDiagnostics(diagnostics, part)
      return
    }

    if (part.type === 'finish-step') {
      this.recordFinishDiagnostics(diagnostics, part)
      return
    }

    if (part.type === 'raw') {
      this.recordRawChunkDiagnostic(diagnostics, part.rawValue)
    }
  }

  public buildNonDisplayableResponseMessage(
    diagnostics: StreamDiagnostics,
    locale: 'zh-CN' | 'en-US' = 'zh-CN'
  ): string {
    const finishReason = (<T,>(value: T) => (isPresent(value) ? value : null))(diagnostics.finishReasons[0] ?? diagnostics.rawFinishReasons[0])
    const zhRetryHint =
      finishReason === 'length'
        ? '请求可能到达了输出 token 上限，也可能遇到服务商高峰、限流或临时网关问题。请稍后重试，或适当提高输出 token 上限。'
        : '这通常是模型服务商当前流量较高、请求被限流或临时网关问题导致的。请稍后重试。'

    if (locale === 'en-US') {
      return 'Model returned an empty response. This may be caused by high provider traffic, rate limiting, or a temporary provider issue — please try again shortly.'
    }

    return `模型返回了空响应。${zhRetryHint}`
  }

  public summarizeStreamDiagnostics(diagnostics: StreamDiagnostics): StreamDiagnosticsSummary {
    const rawSamples = diagnostics.rawSamples.map((sample) => ({
      ...sample,
      keys: sample.keys.slice(0, 12),
      deltaKeys: sample.deltaKeys.slice(0, 12),
      contentBlockKeys: sample.contentBlockKeys.slice(0, 12),
      messageKeys: sample.messageKeys.slice(0, 12),
      messageContentTypes: sample.messageContentTypes.slice(0, 12),
      itemKeys: sample.itemKeys.slice(0, 12),
    }))

    return {
      ...diagnostics,
      rawSamples,
      rawSampleSummaries: rawSamples.map((sample) => this.formatRawDiagnosticSample(sample)),
    }
  }

  private recordFinishDiagnostics(
    diagnostics: StreamDiagnostics,
    part: Extract<TextStreamPart<ToolSet>, { type: 'finish' | 'finish-step' }>
  ): void {
    if (
      typeof part.finishReason === 'string' &&
      !diagnostics.finishReasons.includes(part.finishReason)
    ) {
      diagnostics.finishReasons.push(part.finishReason)
    }

    if (
      typeof part.rawFinishReason === 'string' &&
      !diagnostics.rawFinishReasons.includes(part.rawFinishReason)
    ) {
      diagnostics.rawFinishReasons.push(part.rawFinishReason)
    }

    const usage = part.type === 'finish' ? part.totalUsage : part.usage
    diagnostics.inputTokens = this.maxNullableNumber(
      diagnostics.inputTokens,
      this.readNestedNumber(usage, ['inputTokens']) ??
        this.readNestedNumber(usage, ['promptTokens'])
    )
    diagnostics.outputTokens = this.maxNullableNumber(
      diagnostics.outputTokens,
      this.readNestedNumber(usage, ['outputTokens']) ??
        this.readNestedNumber(usage, ['completionTokens'])
    )
    diagnostics.totalTokens = this.maxNullableNumber(
      diagnostics.totalTokens,
      this.readNestedNumber(usage, ['totalTokens'])
    )
    diagnostics.reasoningTokens = this.maxNullableNumber(
      diagnostics.reasoningTokens,
      this.readNestedNumber(usage, ['reasoningTokens']) ??
        this.readNestedNumber(usage, ['outputTokensDetails', 'reasoningTokens']) ??
        this.readNestedNumber(usage, ['completionTokensDetails', 'reasoningTokens'])
    )
    diagnostics.cachedInputTokens = this.maxNullableNumber(
      diagnostics.cachedInputTokens,
      this.readNestedNumber(usage, ['cachedInputTokens']) ??
        this.readNestedNumber(usage, ['inputTokensDetails', 'cachedTokens']) ??
        this.readNestedNumber(usage, ['promptTokensDetails', 'cachedTokens'])
    )
    diagnostics.costUsd = this.maxNullableNumber(
      diagnostics.costUsd,
      this.readNestedNumber(usage, ['costUsd']) ??
        this.readNestedNumber(usage, ['costUSD']) ??
        this.readNestedNumber(usage, ['totalCostUsd']) ??
        this.readNestedNumber(part, ['providerMetadata', 'usage', 'costUsd']) ??
        this.readNestedNumber(part, ['providerMetadata', 'usage', 'costUSD']) ??
        this.readNestedNumber(part, ['providerMetadata', 'usage', 'totalCostUsd'])
    )
  }

  private recordRawChunkDiagnostic(diagnostics: StreamDiagnostics, rawValue: unknown): void {
    if (diagnostics.rawSamples.length >= MaxRawDiagnosticSamples) {
      return
    }

    if (!rawValue || typeof rawValue !== 'object') {
      diagnostics.rawSamples.push({
        type: null,
        keys: [],
        choiceCount: null,
        deltaType: null,
        deltaKeys: [],
        contentBlockType: null,
        contentBlockKeys: [],
        messageStopReason: null,
        messageModel: null,
        messageContentCount: null,
        messageUsageInputTokens: null,
        messageUsageOutputTokens: null,
        messageKeys: [],
        messageContentTypes: [],
        itemType: null,
        itemKeys: [],
      })
      return
    }

    const record = rawValue as Record<string, unknown>
    const choices = Array.isArray(record.choices) ? record.choices : []
    const firstChoice = choices.find(
      (choice): choice is Record<string, unknown> =>
        !!choice && typeof choice === 'object' && !Array.isArray(choice)
    )
    const delta =
      firstChoice?.delta && typeof firstChoice.delta === 'object'
        ? (firstChoice.delta as Record<string, unknown>)
        : record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
          ? (record.delta as Record<string, unknown>)
          : null
    const contentBlock =
      record.content_block &&
      typeof record.content_block === 'object' &&
      !Array.isArray(record.content_block)
        ? (record.content_block as Record<string, unknown>)
        : null
    const message =
      firstChoice?.message && typeof firstChoice.message === 'object'
        ? (firstChoice.message as Record<string, unknown>)
        : record.message && typeof record.message === 'object' && !Array.isArray(record.message)
          ? (record.message as Record<string, unknown>)
          : null
    const item =
      record.item && typeof record.item === 'object' && !Array.isArray(record.item)
        ? (record.item as Record<string, unknown>)
        : null
    const messageUsage =
      message?.usage && typeof message.usage === 'object' && !Array.isArray(message.usage)
        ? (message.usage as Record<string, unknown>)
        : null
    const messageContent = message?.content

    diagnostics.rawSamples.push({
      type: typeof record.type === 'string' ? record.type : null,
      keys: this.safeObjectKeys(record),
      choiceCount: Array.isArray(record.choices) ? record.choices.length : null,
      deltaType: typeof delta?.type === 'string' ? delta.type : null,
      deltaKeys: delta ? this.safeObjectKeys(delta) : [],
      contentBlockType: typeof contentBlock?.type === 'string' ? contentBlock.type : null,
      contentBlockKeys: contentBlock ? this.safeObjectKeys(contentBlock) : [],
      messageStopReason: typeof message?.stop_reason === 'string' ? message.stop_reason : null,
      messageModel: typeof message?.model === 'string' ? message.model : null,
      messageContentCount: Array.isArray(messageContent) ? messageContent.length : null,
      messageUsageInputTokens: this.readNumber(messageUsage?.input_tokens),
      messageUsageOutputTokens: this.readNumber(messageUsage?.output_tokens),
      messageKeys: message ? this.safeObjectKeys(message) : [],
      messageContentTypes: this.readContentTypes(messageContent),
      itemType: typeof item?.type === 'string' ? item.type : null,
      itemKeys: item ? this.safeObjectKeys(item) : [],
    })
  }

  private formatRawDiagnosticSample(sample: StreamRawChunkDiagnostic): string {
    return [
      `type=${sample.type ?? 'n/a'}`,
      `keys=${sample.keys.join('|') || 'n/a'}`,
      sample.choiceCount == null ? null : `choices=${sample.choiceCount}`,
      sample.deltaType ? `deltaType=${sample.deltaType}` : null,
      !sample.deltaKeys.isEmpty ? `deltaKeys=${sample.deltaKeys.join('|')}` : null,
      sample.contentBlockType ? `contentBlockType=${sample.contentBlockType}` : null,
      !sample.contentBlockKeys.isEmpty
        ? `contentBlockKeys=${sample.contentBlockKeys.join('|')}`
        : null,
      sample.messageStopReason ? `messageStopReason=${sample.messageStopReason}` : null,
      sample.messageModel ? `messageModel=${sample.messageModel}` : null,
      sample.messageContentCount == null
        ? null
        : `messageContentCount=${sample.messageContentCount}`,
      sample.messageUsageInputTokens == null
        ? null
        : `messageUsageInputTokens=${sample.messageUsageInputTokens}`,
      sample.messageUsageOutputTokens == null
        ? null
        : `messageUsageOutputTokens=${sample.messageUsageOutputTokens}`,
      !sample.messageKeys.isEmpty ? `messageKeys=${sample.messageKeys.join('|')}` : null,
      !sample.messageContentTypes.isEmpty
        ? `messageContentTypes=${sample.messageContentTypes.join('|')}`
        : null,
      sample.itemType ? `itemType=${sample.itemType}` : null,
      !sample.itemKeys.isEmpty ? `itemKeys=${sample.itemKeys.join('|')}` : null,
    ]
      .filter((part): part is string => !!part)
      .join(' ')
  }

  private readNumber(value: unknown): Nullable<number> {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  private readNestedNumber(value: unknown, path: string[]): Nullable<number> {
    let current = value
    for (const key of path) {
      if (!current || typeof current !== 'object') {
        return null
      }

      current = (current as Record<string, unknown>)[key]
    }

    return this.readNumber(current)
  }

  private maxNullableNumber(left: Nullable<number>, right: Nullable<number>): Nullable<number> {
    if (left == null) {
      return right
    }

    if (right == null) {
      return left
    }

    return Math.max(left, right)
  }

  private readContentTypes(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return []
    }

    return value
      .map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return null
        }

        const type = (item as Record<string, unknown>).type
        return typeof type === 'string' ? type : null
      })
      .filter((type): type is string => !!type)
  }

  private safeObjectKeys(value: Record<string, unknown>): string[] {
    return Object.keys(value).sort()
  }
}

export { StreamDiagnosticRecorder }
export { StreamDiagnosticRecorder as AgentStreamDiagnosticRecorder }
