import { isArray, isRecord, isString } from '@velaros-ai/velaros/core'

import { restoreDesktopConversationMessageGroups } from '../../../shared/conversation/DesktopChatPersistenceAdapter'
import type { ProductConversationMessage } from '../../../shared/conversation/ProductConversation'
import type {
  ArchivedConversationHandoff,
  ConversationForkHistoryPage,
  ConversationHandoff,
  HandoffMessage,
} from '../../domain/types/ConversationHandoffTypes'
import type { ConversationHandoffFiles } from '../../infrastructure/storage/ConversationHandoffFiles'
import type { ChatStateStoreApi } from '../state/ChatStateStore'

const PageSize = 40

/** 从唯一产品转录读取可见资料，按页释放原始载荷；不读取执行上下文或人员记忆。 */
export class ConversationHandoffService {
  public constructor(
    private readonly history: Pick<ChatStateStoreApi, 'loadOlderMessages' | 'getForkMessageCount'>,
    private readonly files: ConversationHandoffFiles
  ) {}

  public async createForFork(
    sessionId: string,
    signal: AbortSignal
  ): Promise<Nullable<ConversationHandoff>> {
    signal.throwIfAborted()
    const prefixEnd = await this.history.getForkMessageCount(sessionId)
    if (!prefixEnd) return null
    const page = await this.readForkHistory(sessionId, prefixEnd, 6, signal)
    const summary = page.messages
      .map(({ role, text }) => `${role}: ${text.slice(-900)}`)
      .join('\n\n')
    return { prefixEnd, summary }
  }

  public async readForkHistory(
    sessionId: string,
    beforeIndex: number,
    count: number,
    signal: AbortSignal
  ): Promise<ConversationForkHistoryPage> {
    signal.throwIfAborted()
    const page = await this.history.loadOlderMessages(sessionId, beforeIndex, count)
    signal.throwIfAborted()
    const messages = restoreDesktopConversationMessageGroups([page.messages], page.payloads)[0]
    return {
      messages: messages.map((message) => ({
        role: message.peerOrigin ? 'peer' : message.role,
        text: [
          ...message.blocks.flatMap((block) => {
            if (block.type === 'text' && !block.preview) return [block.text]
            if (block.type === 'assistant-source') return [`${block.title ?? ''} ${block.url}`]
            if (block.type === 'assistant-generated-file') return [block.filename]
            return []
          }),
          ...(message.attachments ?? []).map((file) => `${file.name}: ${file.path}`),
        ].join('\n'),
      })),
      beforeIndex: page.hasMore ? page.loadedFromIndex : null,
    }
  }

  public async create(
    sessionId: string,
    directory: string,
    beforeMessageId: Nullable<string>,
    signal: AbortSignal
  ): Promise<Nullable<ArchivedConversationHandoff>> {
    const pages: HandoffMessage[][] = []
    let before = Number.MAX_SAFE_INTEGER
    for (;;) {
      signal.throwIfAborted()
      const page = await this.history.loadOlderMessages(sessionId, before, PageSize)
      const messages = restoreDesktopConversationMessageGroups([page.messages], page.payloads)[0]
      const records: HandoffMessage[] = []
      for (const message of messages) {
        signal.throwIfAborted()
        if (message.id === beforeMessageId) continue
        const record = await this.message(directory, message)
        if (record.text || record.files.length) records.push(record)
      }
      pages.push(records)
      if (!page.hasMore) break
      before = page.loadedFromIndex
    }
    signal.throwIfAborted()
    return this.files.archive(directory, pages.reverse().flat())
  }

  private async message(
    directory: string,
    message: ProductConversationMessage
  ): Promise<HandoffMessage> {
    const blocks = message.blocks
    const parts = blocks.flatMap((block) =>
      block.type === 'text' && !block.preview ? [block.text] : []
    )
    const files = (isArray(message.attachments) ? message.attachments : []).flatMap((item) =>
      isRecord(item) && isString(item.path) && isString(item.name) && isString(item.mediaType)
        ? [{ path: item.path, name: item.name, mediaType: item.mediaType }]
        : []
    )
    if (message.role === 'user')
      for (const image of message.serialized?.imageAttachments ?? [])
        files.push(
          await this.files.asset(directory, {
            name: image.filename,
            mediaType: image.mediaType,
            data: image.data,
            encoding: 'base64',
          })
        )
    for (const block of blocks) {
      if (block.type === 'assistant-source') parts.push(`${block.title ?? ''} ${block.url}`)
      if (block.type === 'widget')
        files.push(
          await this.files.asset(directory, {
            name: `${block.id}.html`,
            mediaType: 'text/html',
            data: block.code,
            encoding: 'utf8',
          })
        )
      if (block.type === 'assistant-generated-file')
        files.push(
          await this.files.asset(directory, {
            name: `${block.id}.json`,
            mediaType: 'application/json',
            encoding: 'utf8',
            data: JSON.stringify({
              filename: block.filename,
              mediaType: block.mediaType,
              data: block.data,
            }),
          })
        )
    }
    return {
      id: message.id,
      role: message.peerOrigin ? 'peer' : message.role,
      text: parts.join('\n'),
      files,
    }
  }
}
