import { logRuntime } from '@velaros/core/logger'
import type { ChatMessage, ChatSessionStateDiskEntry } from '@velaros/core/types'
import {
  asRecord,
  readNumber,
  readString,
} from '@velaros/core/utils/unknownJsonRecord'

const log = logRuntime.tag('SessionSearchParsing')

interface ParsedSessionSummary {
  sessionId: string
  title: string
  kind: 'chat' | 'dev'
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
}

function parseSessionKind(value: unknown): 'chat' | 'dev' {
  return value === 'dev' ? 'dev' : 'chat'
}

function parseSessionMessages(value: unknown): ChatMessage[] {
  if (!isArray(value)) {
    return []
  }

  return value.filter((item): item is ChatMessage => !!item && isObject(item))
}

function parseStoredSessionEntry(entry: ChatSessionStateDiskEntry): Nullable<ParsedSessionSummary> {
  try {
    const parsed = JSON.parse(entry.data) as unknown
    const record = asRecord(parsed)
    if (!record) {
      return null
    }

    const sessionId = readString(record, 'id') ?? entry.sessionId
    const title = readString(record, 'title') ?? ''
    const kind = parseSessionKind(record.kind)
    const createdAt = readNumber(record, 'createdAt') ?? 0
    const updatedAt = readNumber(record, 'updatedAt') ?? createdAt
    const messages = parseSessionMessages(record.messages)

    return {
      sessionId,
      title,
      kind,
      createdAt,
      updatedAt,
      messages,
    }
  } catch (error) {
    // 单个会话文件解析失败不应中断整体搜索，记录后跳过该会话。
    log.warn('failed to parse stored session entry for search', {
      sessionId: entry.sessionId,
      error,
    })
    return null
  }
}

function normalizeSessionSearchText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

export {
  normalizeSessionSearchText,
  type ParsedSessionSummary,
  parseStoredSessionEntry,
}
