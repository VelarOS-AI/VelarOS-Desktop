import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { StoragePaths } from '@velaros/core/constants/storage'
import type {
  ChatContextEvidenceRecord,
  ChatLoadOlderMessagesResponse,
  ChatMessage,
  ChatSessionContextView,
  ChatSessionStateDiskEntry,
} from '@velaros/core/types'
import {
  writeTextFileAtomically,
  writeTextFileAtomicallySync,
} from '@velaros/core/utils/FilePersistence'
import { readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import { storagePathService } from '../core/PathService'

const ChatSessionStateFileName = 'chat-state-v1.json'
const SESSION_STATE_VERSION = 1

interface DiskPayload {
  version: typeof SESSION_STATE_VERSION
  savedAt: number
  /** JSON-serialized StoredChatSession */
  data: string
}

interface StoredSessionContextSnapshot {
  contextView: Nullable<ChatSessionContextView>
  evidenceLedger: ChatContextEvidenceRecord[]
}

interface EvidenceLedgerCandidate {
  id?: any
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
  public async saveSession(sessionId: string, data: string): Promise<void> {
    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    const finalPath = join(dir, ChatSessionStateFileName)
    if (await this.hasUnchangedSessionData(finalPath, data)) {
      return
    }

    await writeTextFileAtomically(finalPath, this.buildPayload(data))
  }

  /** 同步写入，仅在 beforeunload / sendSync 通道中使用；同样走 tmp + rename 原子路径。 */
  public saveSessionSync(sessionId: string, data: string): void {
    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    const finalPath = join(dir, ChatSessionStateFileName)
    if (this.hasUnchangedSessionDataSync(finalPath, data)) {
      return
    }

    writeTextFileAtomicallySync(finalPath, this.buildPayload(data))
  }

  // ── 读取 ───────────────────────────────────────────────────────────────

  /**
   * 扫描所有 session workspace 目录，返回找到的所有 session 状态。
   * 并行读取，忽略读取失败的条目。
   */
  public async loadAllSessions(): Promise<ChatSessionStateDiskEntry[]> {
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
          if (parsed.version === SESSION_STATE_VERSION && isString(parsed.data)) {
            // data 里面有 sessionId，从 data 里解析出来
            const sessionData = JSON.parse(parsed.data) as { id?: string }
            const sessionId = readStringScalar(sessionData?.id)
            if (sessionId) {
              results.push({ sessionId, data: parsed.data })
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
  public async deleteSession(sessionId: string): Promise<void> {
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
  public async loadOlderMessages(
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
      const msg = allMessages[i] as Nullable<{ role?: string }>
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

  public async loadSessionMessages(sessionId: string): Promise<ChatMessage[]> {
    const sessionData = await this.loadSessionData(sessionId)
    return isArray(sessionData?.messages) ? (sessionData.messages as ChatMessage[]) : []
  }

  public async loadSessionContextSnapshot(sessionId: string): Promise<StoredSessionContextSnapshot> {
    const sessionData = await this.loadSessionData(sessionId)
    const runtime = sessionData?.runtime && isObject(sessionData.runtime)
      ? sessionData.runtime as Record<string, unknown>
      : null
    const evidenceLedger = isArray(runtime?.evidenceLedger)
      ? runtime.evidenceLedger.filter((item: unknown): item is ChatContextEvidenceRecord =>
          !!item && isObject(item) && isString((item as EvidenceLedgerCandidate).id)
        )
      : []
    const contextView = sessionData?.contextView && isObject(sessionData.contextView)
      ? sessionData.contextView as ChatSessionContextView
      : null

    return {
      contextView,
      evidenceLedger,
    }
  }

  private async loadSessionData(sessionId: string): Promise<Nullable<Record<string, any>>> {
    const filePath = join(
      storagePathService.getSessionWorkspaceDir(sessionId),
      ChatSessionStateFileName
    )
    if (!existsSync(filePath)) {
      return null
    }

    const raw = await readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<DiskPayload>
    if (parsed.version !== SESSION_STATE_VERSION ||!isString(parsed.data)) {
      return null
    }

    const sessionData = JSON.parse(parsed.data)
    return sessionData && isObject(sessionData)
      ? sessionData
      : null
  }

  // ── 内部工具 ────────────────────────────────────────────────────────────

  private async hasUnchangedSessionData(filePath: string, data: string): Promise<boolean> {
    if (!existsSync(filePath)) {
      return false
    }

    try {
      const raw = await readFile(filePath, 'utf-8')
      return this.isSameSessionPayload(raw, data)
    } catch {
      return false
    }
  }

  private hasUnchangedSessionDataSync(filePath: string, data: string): boolean {
    if (!existsSync(filePath)) {
      return false
    }

    try {
      const raw = readFileSync(filePath, 'utf-8')
      return this.isSameSessionPayload(raw, data)
    } catch {
      return false
    }
  }

  private isSameSessionPayload(raw: string, data: string): boolean {
    try {
      const parsed = JSON.parse(raw) as Partial<DiskPayload>
      return parsed.version === SESSION_STATE_VERSION && parsed.data === data
    } catch {
      return false
    }
  }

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
