import { createHash } from 'node:crypto'
import { basename } from 'node:path'

import type { ModelMessage } from 'ai'

import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

/** 负责提取和规范化会话记忆里的文本线索。 */
class MemoryText {
  public hashKey(value: string): string {
    return createHash('sha1')
      .update(value)
      .digest('hex')
  }

  public normalizeTaskKey(task: string): string {
    return task.trim().replace(/\s+/g, ' ').toLowerCase()
  }

  public getTaskKey(task: string): string {
    return this.normalizeTaskKey(task)
  }

  public getTaskPathHints(messages: ModelMessage[]): string[] {
    const task = this.extractLatestUserText(messages)
    if (!task) {
      return []
    }

    const rawMatches = task.match(/[`'"]?([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]+)[`'"]?/g) ?? []
    const hints = rawMatches
      .map((value) => this.normalizePathHint(value))
      .filter((value): value is string => !!value)

    return hints
      .filter((value, index, values) => values.indexOf(value) === index)
      .slice(0, 8)
  }

  public getTaskSymbolHints(messages: ModelMessage[]): string[] {
    const task = this.extractLatestUserText(messages)
    if (!task) {
      return []
    }

    const rawMatches = task.match(/[`'"]?([A-Za-z_$][\w$]{2,})[`'"]?/g) ?? []
    return rawMatches
      .map((value) => value.replace(/^[`'"]+|[`'"]+$/g, ''))
      .filter((value) => this.isLikelySymbolHint(value))
      .filter((value, index, values) => values.indexOf(value) === index)
      .slice(0, 8)
  }

  public buildRecallQuery(messages: ModelMessage[], workspaceRoot: string): string {
    const task = this.extractLatestUserText(messages)
    if (task) {
      return task
    }

    const pathHints = this.getTaskPathHints(messages)
    if (!pathHints.isEmpty) {
      return pathHints.join(' ')
    }

    return basename(workspaceRoot) || 'coding'
  }

  public extractLatestUserText(messages: ModelMessage[]): Nullable<string> {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'user') continue
      const text = this.extractTextContent(message)
      if (text) return text
    }

    return null
  }

  public extractLatestAssistantText(messages: ModelMessage[]): Nullable<string> {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'assistant') continue
      const text = this.extractTextContent(message)
      if (text) return text
    }

    return null
  }

  public truncate(value: string, maxLength: number): string {
    return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value
  }

  public normalizeComparablePath(value: string): string {
    return platformCompatibility.toPortablePathText(value.trim()).replace(/^\.?\//, '')
  }

  private extractTextContent(message: ModelMessage): Nullable<string> {
    if (isString(message.content)) {
      return this.normalizeText(message.content)
    }

    if (!isArray(message.content)) {
      return null
    }

    const text = message.content
      .filter((part): part is { type: 'text'; text: string } => {
        if (!isObject(part) || !isPresent(part)) {
          return false
        }
        const record = part as { type?: unknown; text?: unknown }
        return record.type === 'text' && isString(record.text)
      })
      .map((part) => part.text)
      .join(' ')

    return this.normalizeText(text)
  }

  private normalizeText(value: string): Nullable<string> {
    const normalized = value.trim().replace(/\s+/g, ' ')
    return normalized || null
  }

  private normalizePathHint(value: string): Nullable<string> {
    const normalized = platformCompatibility.toPortablePathText(value.trim())
      .replace(/^[`'"]+|[`'"],.:;!?]+$/g, '')
      .replace(/^\.?\//, '')
    return normalized || null
  }

  private isLikelySymbolHint(value: string): boolean {
    const normalized = value.trim()
    if (normalized.length < 3) {
      return false
    }

    const commonWords = new Set([
      'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'file', 'files',
      'path', 'paths', 'need', 'make', 'move', 'read', 'write', 'update', 'change',
      'build', 'test', 'lint', 'code', 'task', 'project',
    ])

    if (commonWords.has(normalized.toLowerCase())) {
      return false
    }

    return /[A-Z_$]/.test(normalized) || normalized.includes('_') || normalized.includes('$')
  }
}

export { MemoryText }
export { MemoryText as AgentMemoryTextHelper }
