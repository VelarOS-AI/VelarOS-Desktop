class RawStreamText {
  public extractReasoningDeltaFromRawChunk(rawValue: unknown): string {
    if (!rawValue || typeof rawValue !== 'object') {
      return ''
    }

    const record = rawValue as Record<string, unknown>
    const anthropicReasoningText = this.extractAnthropicReasoningText(record)
    if (anthropicReasoningText) {
      return anthropicReasoningText
    }

    const responseReasoningText = this.extractResponsesReasoningText(record)
    if (responseReasoningText) {
      return responseReasoningText
    }

    const choices = record.choices
    if (!Array.isArray(choices)) {
      return ''
    }

    return choices
      .map((choice) => {
        if (!choice || typeof choice !== 'object') {
          return ''
        }

        const delta = (choice as { delta?: unknown }).delta
        if (!delta || typeof delta !== 'object') {
          return ''
        }

        const record = delta as Record<string, unknown>
        return (
          this.readReasoningText(record.reasoning_content) ||
          this.readReasoningText(record.reasoningContent) ||
          this.readReasoningText(record.reasoning) ||
          this.readReasoningText(record.thinking) ||
          this.readReasoningText(record.thought) ||
          this.readReasoningText(record.thoughts) ||
          this.readReasoningText(record.reasoning_details) ||
          this.readReasoningText(record.reasoningDetails)
        )
      })
      .join('')
  }

  public extractVisibleTextFromRawChunk(rawValue: unknown): string {
    if (!rawValue || typeof rawValue !== 'object') {
      return ''
    }

    const record = rawValue as Record<string, unknown>
    const anthropicText = this.extractAnthropicVisibleText(record)
    if (anthropicText) {
      return anthropicText
    }

    const responseText = this.extractResponsesVisibleText(record)
    if (responseText) {
      return responseText
    }

    const choices = record.choices
    if (!Array.isArray(choices)) {
      return ''
    }

    return choices
      .map((choice) => {
        if (!choice || typeof choice !== 'object') {
          return ''
        }

        const choiceRecord = choice as Record<string, unknown>
        return [
          this.extractChoiceVisibleText(choiceRecord.delta),
          this.extractChoiceVisibleText(choiceRecord.message),
        ].join('')
      })
      .join('')
  }

  private extractResponsesReasoningText(record: Record<string, unknown>): string {
    if (record.type === 'response.reasoning_summary_text.delta') {
      return this.readReasoningText(record.delta)
    }

    if (record.type === 'response.output_item.done') {
      return this.extractResponseReasoningItemText(record.item)
    }

    return ''
  }

  private extractAnthropicReasoningText(record: Record<string, unknown>): string {
    const type = record.type
    if (type !== 'content_block_delta' && type !== 'content_block_start') {
      return ''
    }

    const delta =
      record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
        ? (record.delta as Record<string, unknown>)
        : null
    const contentBlock =
      record.content_block &&
      typeof record.content_block === 'object' &&
      !Array.isArray(record.content_block)
        ? (record.content_block as Record<string, unknown>)
        : null
    const deltaType = typeof delta?.type === 'string' ? delta.type : null
    const contentBlockType = typeof contentBlock?.type === 'string' ? contentBlock.type : null

    if (deltaType === 'thinking_delta') {
      return (
        this.readReasoningText(delta?.thinking) ||
        this.readReasoningText(delta?.thought) ||
        this.readReasoningText(delta?.text)
      )
    }

    if (contentBlockType === 'thinking' || contentBlockType === 'redacted_thinking') {
      return (
        this.readReasoningText(contentBlock?.thinking) || this.readReasoningText(contentBlock?.text)
      )
    }

    return ''
  }

  private extractResponseReasoningItemText(item: unknown): string {
    if (!item || typeof item !== 'object') {
      return ''
    }

    const record = item as Record<string, unknown>
    if (record.type !== 'reasoning') {
      return ''
    }

    return this.readReasoningText(record.summary)
  }

  private extractResponsesVisibleText(record: Record<string, unknown>): string {
    const type = record.type
    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
      return this.readVisibleText(record.delta)
    }

    if (type === 'response.output_item.done') {
      return this.extractResponseOutputItemText(record.item)
    }

    return ''
  }

  private extractAnthropicVisibleText(record: Record<string, unknown>): string {
    const type = record.type
    if (
      type !== 'content_block_delta' &&
      type !== 'content_block_start' &&
      type !== 'message_start'
    ) {
      return ''
    }

    const delta =
      record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
        ? (record.delta as Record<string, unknown>)
        : null
    const contentBlock =
      record.content_block &&
      typeof record.content_block === 'object' &&
      !Array.isArray(record.content_block)
        ? (record.content_block as Record<string, unknown>)
        : null
    const message =
      record.message && typeof record.message === 'object' && !Array.isArray(record.message)
        ? (record.message as Record<string, unknown>)
        : null
    const deltaType = typeof delta?.type === 'string' ? delta.type : null
    const contentBlockType = typeof contentBlock?.type === 'string' ? contentBlock.type : null

    if (type === 'content_block_delta') {
      return deltaType === 'text_delta' || deltaType === null
        ? this.readVisibleText(delta?.text)
        : ''
    }

    if (type === 'content_block_start') {
      return contentBlockType === 'text' || contentBlockType === null
        ? this.readVisibleText(contentBlock?.text)
        : ''
    }

    return this.readVisibleText(message?.content)
  }

  private extractResponseOutputItemText(item: unknown): string {
    if (!item || typeof item !== 'object') {
      return ''
    }

    const record = item as Record<string, unknown>
    if (record.type !== 'message') {
      return ''
    }

    return this.readVisibleText(record.content)
  }

  private extractChoiceVisibleText(value: unknown): string {
    if (!value || typeof value !== 'object') {
      return ''
    }

    const record = value as Record<string, unknown>
    return [this.readVisibleText(record.refusal), this.readVisibleText(record.content)].join('')
  }

  private readVisibleText(value: unknown): string {
    if (typeof value === 'string') {
      return value
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.readVisibleText(item)).join('')
    }

    if (!value || typeof value !== 'object') {
      return ''
    }

    const record = value as Record<string, unknown>
    return this.readVisibleText(record.text) || this.readVisibleText(record.content)
  }

  private readReasoningText(value: unknown): string {
    if (typeof value === 'string') {
      return value
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.readReasoningText(item)).join('')
    }

    if (!value || typeof value !== 'object') {
      return ''
    }

    const record = value as Record<string, unknown>
    return (
      this.readReasoningText(record.text) ||
      this.readReasoningText(record.content) ||
      this.readReasoningText(record.summary) ||
      this.readReasoningText(record.delta)
    )
  }
}

export { RawStreamText }
export { RawStreamText as AgentRawStreamTextExtractor }
