import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatSessionStateDiskEntry } from '../../../shared/types'
import { StoragePaths } from '../../../shared/constants/storage'
import { storagePathService } from '../core/PathService'

const SESSION_STATE_FILE = 'chat-state-v1.json'
const SESSION_STATE_VERSION = 1

interface DiskPayload {
  version: typeof SESSION_STATE_VERSION
  savedAt: number
  /** JSON-serialized StoredChatSession */
  data: string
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
class ChatSessionStateStore {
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
    const finalPath = join(dir, SESSION_STATE_FILE)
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
    const finalPath = join(dir, SESSION_STATE_FILE)
    const tmpPath = `${finalPath}.tmp`
    try {
      writeFileSync(tmpPath, this.buildPayload(data), 'utf-8')
      renameSync(tmpPath, finalPath)
    } catch (error) {
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        // tmp 清理失败本身不应阻塞调用方关闭流程，记录日志即可
        Log.tag('ChatSessionStateStore').warn('failed to cleanup tmp session state', { tmpPath })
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
      entries = readdirSync(sessionsBaseDir).filter((name) =>
        name.startsWith('session-')
      )
    } catch (error) {
      Log.tag('ChatSessionStateStore').error('failed to read sessions base dir', { error })
      return []
    }

    const results: ChatSessionStateDiskEntry[] = []

    await Promise.allSettled(
      entries.map(async (dirName) => {
        const filePath = join(sessionsBaseDir, dirName, SESSION_STATE_FILE)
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
          Log.tag('ChatSessionStateStore').error('failed to read session state file', { error, dirName })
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
      SESSION_STATE_FILE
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
  ): Promise<{ messages: unknown[]; loadedFromIndex: number; hasMore: boolean }> {
    const filePath = join(
      storagePathService.getSessionWorkspaceDir(sessionId),
      SESSION_STATE_FILE
    )
    if (!existsSync(filePath)) {
      return { messages: [], loadedFromIndex: beforeIndex, hasMore: false }
    }

    const raw = await readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<DiskPayload>
    if (parsed.version !== SESSION_STATE_VERSION || typeof parsed.data !== 'string') {
      return { messages: [], loadedFromIndex: beforeIndex, hasMore: false }
    }

    const sessionData = JSON.parse(parsed.data) as { messages?: unknown[] }
    const allMessages = Array.isArray(sessionData.messages) ? sessionData.messages : []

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

export { ChatSessionStateStore }
