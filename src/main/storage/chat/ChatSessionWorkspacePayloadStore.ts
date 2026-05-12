import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '../../../shared/types'
import { compactToolResultForDisplay } from '../../../shared/utils/toolResultSerialization'
import { WorkspaceInternalEntryNames } from '../../../shared/constants/workspaceVisibility'
import { storagePathService } from '../core/PathService'

interface StoredChatSessionWorkspacePayloadFile {
  version: 2
  savedAt: number
  userMessages: Record<string, SerializedMessage>
  assistantMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
}

const WorkspacePayloadFileName = WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS

/**
 * 会话工作区 payload 持久化。
 *
 * 保存某个 session 下用户/助手消息内容以及工具结果的“大对象”——这些数据被故意从
 * ChatSessionStateStore 里抽出来单独存储，目的是把高频更新（最近一条消息、工具流式结果）
 * 与整体 session 元数据分离，减小每次写盘体积。文件格式 version=2，整张表全量覆盖写入；
 * 三类映射全空时直接删除文件，避免遗留空 JSON。
 *
 * 数据格式约束：
 *  - userMessages：键为消息 id，value 必须 role === 'user'。
 *  - assistantMessages：键为消息 id，value 必须 role === 'assistant'。
 *  - toolResults：键为 toolCallId，value 必须含 serializedResult 字符串和 displayResult 字段；
 *    其中 displayResult 会再经 compactToolResultForDisplay 缩减，便于回放时控制内存。
 *
 * 与 ChatSessionStateStore 的协作：状态机/列表用 ChatSessionStateStore；当某条消息或工具
 * 卡片需要展开“完整内容”时再去这里加载，按需触发 Chat_LoadSessionWorkspacePayloads。
 */
class ChatSessionWorkspacePayloadStore {
  /**
   * 全量覆盖写入：所有 payload 为空时改为删除文件。
   *
   * 采用 `tmp + rename` 原子写入：避免在写入过程中崩溃留下半写文件污染回放。
   */
  async saveSessionPayloads(snapshot: ChatSessionWorkspacePayloadSnapshot): Promise<void> {
    const normalized = this.normalizeSnapshot(snapshot)
    const filePath = this.getPayloadFilePath(normalized.sessionId)

    if (
      !Object.keys(normalized.userMessages).length &&
      !Object.keys(normalized.assistantMessages).length &&
      !Object.keys(normalized.toolResults).length
    ) {
      await rm(filePath, { force: true })
      return
    }

    await mkdir(dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.tmp`
    try {
      await writeFile(
        tmpPath,
        JSON.stringify({
          version: 2,
          savedAt: Date.now(),
          userMessages: normalized.userMessages,
          assistantMessages: normalized.assistantMessages,
          toolResults: normalized.toolResults,
        } satisfies StoredChatSessionWorkspacePayloadFile),
        'utf-8'
      )
      await rename(tmpPath, filePath)
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined)
      throw error
    }
  }

  /** 同步写入，仅在 beforeunload / sendSync 通道中使用，确保关闭前数据落盘；同样走 tmp + rename。 */
  saveSessionPayloadsSync(snapshot: ChatSessionWorkspacePayloadSnapshot): void {
    const normalized = this.normalizeSnapshot(snapshot)
    const filePath = this.getPayloadFilePath(normalized.sessionId)

    if (
      !Object.keys(normalized.userMessages).length &&
      !Object.keys(normalized.assistantMessages).length &&
      !Object.keys(normalized.toolResults).length
    ) {
      rmSync(filePath, { force: true })
      return
    }

    mkdirSync(dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.tmp`
    try {
      writeFileSync(
        tmpPath,
        JSON.stringify({
          version: 2,
          savedAt: Date.now(),
          userMessages: normalized.userMessages,
          assistantMessages: normalized.assistantMessages,
          toolResults: normalized.toolResults,
        } satisfies StoredChatSessionWorkspacePayloadFile),
        'utf-8'
      )
      renameSync(tmpPath, filePath)
    } catch (error) {
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        Log.tag('ChatSessionWorkspacePayloadStore').warn(
          'failed to cleanup tmp payload file',
          { tmpPath }
        )
      }
      throw error
    }
  }

  /**
   * 读取并校验某个 session 的 payload 快照。
   *
   * 任何异常（文件缺失、JSON 损坏、版本不匹配）都返回空快照，让上层走“无缓存”路径
   * 而不是把错误冒泡到 renderer。这样即便磁盘文件被外部清理，UI 也能继续工作。
   */
  async loadSessionPayloads(sessionId: string): Promise<ChatSessionWorkspacePayloadSnapshot> {
    const normalizedSessionId = sessionId.trim()
    const filePath = this.getPayloadFilePath(normalizedSessionId)

    if (!normalizedSessionId || !existsSync(filePath)) {
      return {
        sessionId: normalizedSessionId,
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }
    }

    try {
      const raw = await readFile(filePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<StoredChatSessionWorkspacePayloadFile>

      if (parsed.version !== 2) {
        return {
          sessionId: normalizedSessionId,
          userMessages: {},
          assistantMessages: {},
          toolResults: {},
        }
      }

      return {
        sessionId: normalizedSessionId,
        userMessages: this.normalizeUserMessages(parsed.userMessages),
        assistantMessages: this.normalizeSerializedMessages(parsed.assistantMessages, 'assistant'),
        toolResults: this.normalizeToolResults(parsed.toolResults),
      }
    } catch (error) {
      Log.tag('ChatSessionWorkspacePayloadStore').error(
        'failed to load workspace payload',
        { error, sessionId: normalizedSessionId }
      )
      return {
        sessionId: normalizedSessionId,
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }
    }
  }

  private getPayloadFilePath(sessionId: string): string {
    return join(storagePathService.getSessionWorkspaceDir(sessionId), WorkspacePayloadFileName)
  }

  private normalizeSnapshot(
    snapshot: ChatSessionWorkspacePayloadSnapshot
  ): ChatSessionWorkspacePayloadSnapshot {
    return {
      sessionId: snapshot.sessionId.trim(),
      userMessages: this.normalizeUserMessages(snapshot.userMessages),
      assistantMessages: this.normalizeSerializedMessages(
        snapshot.assistantMessages,
        'assistant'
      ),
      toolResults: this.normalizeToolResults(snapshot.toolResults),
    }
  }

  private normalizeSerializedMessages(
    messages: Record<string, SerializedMessage> | undefined,
    expectedRole: 'user' | 'assistant'
  ): Record<string, SerializedMessage> {
    if (!messages || typeof messages !== 'object') {
      return {}
    }

    return Object.fromEntries(
      Object.entries(messages).filter(
        ([messageId, message]) =>
          !!messageId.trim() &&
          !!message &&
          typeof message === 'object' &&
          message.role === expectedRole &&
          Array.isArray(message.textBlocks) &&
          Array.isArray(message.toolCalls)
      )
    )
  }

  private normalizeUserMessages(
    userMessages: Record<string, SerializedMessage> | undefined
  ): Record<string, SerializedMessage> {
    return this.normalizeSerializedMessages(userMessages, 'user')
  }

  private normalizeToolResults(
    toolResults: Record<string, unknown> | undefined
  ): Record<string, ChatSessionWorkspaceToolResultPayload> {
    if (!toolResults || typeof toolResults !== 'object') {
      return {}
    }

    return Object.fromEntries(
      Object.entries(toolResults).flatMap(([toolCallId, payload]) => {
        if (!toolCallId.trim()) {
          return []
        }

        const normalizedPayload = this.normalizeToolResultPayload(payload)
        return normalizedPayload ? [[toolCallId, normalizedPayload] as const] : []
      })
    )
  }

  private normalizeToolResultPayload(
    payload: unknown
  ): ChatSessionWorkspaceToolResultPayload | null {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const serializedResult = Reflect.get(payload, 'serializedResult')
      const displayResult = Reflect.get(payload, 'displayResult')

      if (
        typeof serializedResult === 'string' &&
        !serializedResult.isBlank &&
        Object.prototype.hasOwnProperty.call(payload, 'displayResult')
      ) {
        return {
          serializedResult,
          displayResult: compactToolResultForDisplay(displayResult),
        }
      }
    }

    return null
  }
}

export { ChatSessionWorkspacePayloadStore }
