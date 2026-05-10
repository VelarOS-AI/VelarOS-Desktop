import type { ChatMessage } from '@shared/types'
import type { ChatSession, ChatState } from '../../runtime/models/chatTypes'

// ─── 类型 ─────────────────────────────────────────────────────────────────────

/**
 * 单条消息的骨架摘要。
 * - 只保留 text block 的文本预览（截断），用于估算气泡高度
 * - thinking block 不存内容，只标记 hasThinking
 * - tool-call block 只记录数量，不存结果
 */
export interface ChatSessionSkeletonMessage {
  id: string
  role: 'user' | 'assistant'
  textPreview: string
  hasThinking: boolean
  toolCallCount: number
  timestamp: number
}

export interface ChatSessionSkeletonEntry {
  sessionId: string
  savedAt: number
  messages: ChatSessionSkeletonMessage[]
}

interface SkeletonCacheStore {
  version: 1
  activeSessionId: string
  sessions: ChatSessionSkeletonEntry[]
}

// ─── 常量 ─────────────────────────────────────────────────────────────────────

const SKELETON_CACHE_VERSION = 1 as const
const SKELETON_CACHE_KEY = 'velaros-desktop.chat.skeleton.v1'
/** 缓存最近活跃的 N 个 session，超出后最老的被淘汰。 */
const MAX_CACHED_SESSIONS = 5
/** 每个 session 只缓存最后 N 条消息，避免骨架 DOM 过多。 */
const MAX_SKELETON_MESSAGES_PER_SESSION = 30
/** textPreview 最大字符数，超出截断。 */
const TEXT_PREVIEW_MAX_CHARS = 300

// ─── 构建 ─────────────────────────────────────────────────────────────────────

function buildSkeletonMessage(message: ChatMessage): ChatSessionSkeletonMessage {
  let textPreview = ''
  let hasThinking = false
  let toolCallCount = 0

  for (const block of message.blocks) {
    if (block.type === 'text') {
      if (textPreview.length < TEXT_PREVIEW_MAX_CHARS) {
        textPreview += (textPreview ? '\n' : '') + block.text
      }
    } else if (block.type === 'thinking') {
      // 思考内容不进骨架，只做标记
      hasThinking = true
    } else if (block.type === 'tool-call') {
      toolCallCount++
    }
  }

  if (textPreview.length > TEXT_PREVIEW_MAX_CHARS) {
    textPreview = textPreview.slice(0, TEXT_PREVIEW_MAX_CHARS)
  }

  return {
    id: message.id,
    role: message.role,
    textPreview,
    hasThinking,
    toolCallCount,
    timestamp: message.timestamp,
  }
}

function buildSessionSkeletonEntry(session: ChatSession): ChatSessionSkeletonEntry {
  // 只取最后 N 条，滚底后用户看到的正是这部分
  const tail = session.messages.slice(-MAX_SKELETON_MESSAGES_PER_SESSION)
  return {
    sessionId: session.id,
    savedAt: Date.now(),
    messages: tail.map(buildSkeletonMessage),
  }
}

// ─── 读写 ─────────────────────────────────────────────────────────────────────

/**
 * 写入骨架缓存到 localStorage。
 * 在 persistState 之后同步调用，非关键路径，失败静默。
 */
export function persistSkeletonCache(state: ChatState): void {
  if (typeof window === 'undefined') return

  try {
    const recentSessions = [...state.sessions]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CACHED_SESSIONS)

    const store: SkeletonCacheStore = {
      version: SKELETON_CACHE_VERSION,
      activeSessionId: state.activeSessionId,
      sessions: recentSessions.map(buildSessionSkeletonEntry),
    }

    window.localStorage.setItem(SKELETON_CACHE_KEY, JSON.stringify(store))
  } catch {
    // 骨架缓存非关键路径，失败不影响主流程
  }
}

/**
 * 同步读取指定 session 的骨架缓存。
 * localStorage 读取极快（< 1ms），不会阻塞渲染。
 */
export function loadSessionSkeletonCache(
  sessionId: string
): ChatSessionSkeletonEntry | null {
  if (typeof window === 'undefined' || !sessionId) return null

  try {
    const raw = window.localStorage.getItem(SKELETON_CACHE_KEY)
    if (!raw) return null

    const store = JSON.parse(raw) as Partial<SkeletonCacheStore>
    if (store.version !== SKELETON_CACHE_VERSION || !Array.isArray(store.sessions)) {
      return null
    }

    return store.sessions.find((s) => s.sessionId === sessionId) ?? null
  } catch {
    return null
  }
}
