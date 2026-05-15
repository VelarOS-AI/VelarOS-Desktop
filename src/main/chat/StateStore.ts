import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ChatContextEvidenceRecord,
  ChatLoadOlderMessagesResponse,
  ChatMessage,
  ChatSessionContextView,
  ChatSessionStateDiskEntry,
} from '@velaros/core/types'

import { StoragePaths } from '../../shared/constants/storage'
import { storagePathService } from '../storage/core/PathService'

const ChatSessionStateFileName = 'chat-state-v1.json'
const SESSION_STATE_VERSION = 1

interface DiskPayload {
  version: typeof SESSION_STATE_VERSION
  savedAt: number
  /** JSON-serialized StoredChatSession */
  data: string
}

interface StoredSessionContextSnapshot {
  contextView: ChatSessionContextView | null
  evidenceLedger: ChatContextEvidenceRecord[]
}

/**
 * 每个 session 的完整状态持久化到独立 JSON 文件。
 *
 * 路径：{sessionWorkspaceDir}/chat-state-v1.json
 *
 * 这是消息文本内容的权威磁盘存储——localStorage 只做预热缓存，
 * 不保证落盘时机；此文件通过主进程同步写入，不依赖 Chromium
 * localStorage 的异步 commit 机制，确保重启后数据完整。
 */
class ChatStateStore {
  // ── 写入 ───────────────────────────────────────────────────────────────

  /**
   * 异步保存某个 session 的完整状态。
   *
   * 采用 `tmp + rename` 原子写入：进程在 write 中途崩溃也只会留下 `.tmp` 残片，
   * 不会污染正式状态文件。失败时主动清理 `.tmp`，避免下次启动看到孤儿文件。
   */
  async saveSession(sessionId: string, data: string): Promise<void> {
    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    await mkdir(dir, { recursive: true })
    const finalPath = join(dir, ChatSessionStateFileName)
    const tmpPath = `${finalPath}.tmp`
    try {
      await writeFile(tmpPath, this.buildPayload(data), 'utf-8')
      await rename(tmpPath, finalPath)
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined)
      throw error
    }
  }

  /** 同步写入，仅在 beforeunload / sendSync 通道中使用；同样走 tmp + rename 原子路径。 */
  saveSessionSync(sessionId: string, data: string): void {
    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    mkdirSync(dir, { recursive: true })
    const finalPath = join(dir, ChatSessionStateFileName)
    const tmpPath = `${finalPath}.tmp`
    try {
      writeFileSync(tmpPath, this.buildPayload(data), 'utf-8')
      renameSync(tmpPath, finalPath)
    } catch (error) {
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        // tmp 清理失败本身不应阻塞调用方关闭流程，记录日志即可
        Log.tag('ChatStateStore').warn('failed to cleanup tmp session state', { tmpPath })
      }
      throw error
    }
  }

  // ── 读取 ───────────────────────────────────────────────────────────────

  /**
   * 扫描所有 session workspace 目录，返回找到的所有 session 状态。
   * 并行读取，忽略读取失败的条目。
   */
  async loadAllSessions(): Promise<ChatSessionStateDiskEntry[]> {
    const sessionsBaseDir = this.getSessionsBaseDir()
    if (!existsSync(sessionsBaseDir)) return []

    let entries: string[]
    try {
      entries = readdirSync(sessionsBaseDir).filter((name) => name.startsWith('session-'))
    } catch (error) {
      Log.tag('ChatStateStore').error('failed to read sessions base dir', { error })
      return []
    }

    const results: ChatSessionStateDiskEntry[] = []

    await Promise.allSettled(
      entries.map(async (dirName) => {
        const filePath = join(sessionsBaseDir, dirName, ChatSessionStateFileName)
        if (!existsSync(filePath)) return

        try {
          const raw = await readFile(filePath, 'utf-8')
          const parsed = JSON.parse(raw) as Partial<DiskPayload>
          if (parsed.version === SESSION_STATE_VERSION && typeof parsed.data === 'string') {
            // data 里面有 sessionId，从 data 里解析出来
            const sessionData = JSON.parse(parsed.data) as { id?: string }
            const sessionId = sessionData?.id
            if (typeof sessionId === 'string' && sessionId.trim()) {
              results.push({ sessionId: sessionId.trim(), data: parsed.data })
            }
          }
        } catch (error) {
          Log.tag('ChatStateStore').error('failed to read session state file', { error, dirName })
        }
      })
    )

    return results
  }

  // ── 删除 ───────────────────────────────────────────────────────────────

  /**
   * 删除某个 session 的状态文件。
   *
   * 只删 chat-state 文件本身；workspace 目录中的 payload/runtime artifacts 由各自 store 管理。
   */
  async deleteSession(sessionId: string): Promise<void> {
    const filePath = join(
      storagePathService.getSessionWorkspaceDir(sessionId),
      ChatSessionStateFileName
    )
    await rm(filePath, { force: true })
  }

  // ── 翻页加载 ────────────────────────────────────────────────────────────

  /**
   * 加载指定 session 中较旧的消息分块。
   *
   * @param beforeIndex 已在内存中的消息在全量数组里的起始下标（取该位置之前的消息）
   * @param count 期望加载条数（实际对齐到对话轮次边界）
   */
  async loadOlderMessages(
    sessionId: string,
    beforeIndex: number,
    count: number
  ): Promise<ChatLoadOlderMessagesResponse> {
    const allMessages = await this.loadSessionMessages(sessionId)
    if (!allMessages.length) {
      return { messages: [], loadedFromIndex: beforeIndex, hasMore: false }
    }

    const targetEnd = Math.min(beforeIndex, allMessages.length)
    if (targetEnd <= 0) {
      return { messages: [], loadedFromIndex: 0, hasMore: false }
    }

    // 从 targetEnd 往前取 count 条，然后对齐到最近的 user 消息边界
    const naiveStart = Math.max(0, targetEnd - count)
    let alignedStart = naiveStart
    for (let i = naiveStart; i < targetEnd; i++) {
      const msg = allMessages[i] as { role?: string } | null
      if (msg?.role === 'user') {
        alignedStart = i
        break
      }
    }

    return {
      messages: allMessages.slice(alignedStart, targetEnd),
      loadedFromIndex: alignedStart,
      hasMore: alignedStart > 0,
    }
  }

  async loadSessionMessages(sessionId: string): Promise<ChatMessage[]> {
    const sessionData = await this.loadSessionData(sessionId)
    return Array.isArray(sessionData?.messages) ? sessionData.messages : []
  }

  async loadSessionContextSnapshot(sessionId: string): Promise<StoredSessionContextSnapshot> {
    const sessionData = await this.loadSessionData(sessionId)
    const runtime = sessionData?.runtime && typeof sessionData.runtime === 'object'
      ? sessionData.runtime as { evidenceLedger?: unknown }
      : null
    const evidenceLedger = Array.isArray(runtime?.evidenceLedger)
      ? runtime.evidenceLedger.filter((item): item is ChatContextEvidenceRecord =>
          !!item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string'
        )
      : []
    const contextView = sessionData?.contextView && typeof sessionData.contextView === 'object'
      ? sessionData.contextView as ChatSessionContextView
      : null

    return {
      contextView,
      evidenceLedger,
    }
  }

  private async loadSessionData(sessionId: string): Promise<Record<string, unknown> | null> {
    const filePath = join(
      storagePathService.getSessionWorkspaceDir(sessionId),
      ChatSessionStateFileName
    )
    if (!existsSync(filePath)) {
      return null
    }

    const raw = await readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<DiskPayload>
    if (parsed.version !== SESSION_STATE_VERSION || typeof parsed.data !== 'string') {
      return null
    }

    const sessionData = JSON.parse(parsed.data) as unknown
    return sessionData && typeof sessionData === 'object'
      ? sessionData as Record<string, unknown>
      : null
  }

  // ── 内部工具 ────────────────────────────────────────────────────────────

  private buildPayload(data: string): string {
    return JSON.stringify({
      version: SESSION_STATE_VERSION,
      savedAt: Date.now(),
      data,
    } satisfies DiskPayload)
  }

  private getSessionsBaseDir(): string {
    return join(storagePathService.getRootDir(), StoragePaths.SESSION_WORKSPACE_DIR)
  }
}

export { ChatSessionStateFileName, ChatStateStore }
