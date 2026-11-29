import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  branchTimelineKey,
  ChatSessionStorageVersion,
  DEFAULT_ACTIVE_BRANCH_ID,
} from '@velaros/ipc'
import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'
import { afterEach, expect, test } from 'bun:test'

import { ConversationHandoffService } from '../../../../../src/main/application/services/ConversationHandoffService'
import { ChatStateStore } from '../../../../../src/main/application/state/ChatStateStore'
import type { HandoffMessage } from '../../../../../src/main/domain/types/ConversationHandoffTypes'
import { ConversationHandoffFiles } from '../../../../../src/main/infrastructure/storage/ConversationHandoffFiles'
import { packDesktopConversationMessages } from '../../../../../src/shared/conversation/DesktopChatPersistenceAdapter'
import type { ProductConversationMessage } from '../../../../../src/shared/conversation/ProductConversation'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture(messages: ProductConversationMessage[]) {
  const root = await mkdtemp(join(tmpdir(), 'conversation-handoff-'))
  roots.push(root)
  const history = new ChatStateStore({
    paths: {
      getChatSessionsPath: () => root,
      getSessionPath: (id) => join(root, id),
      getSessionArchivePath: (id) => join(root, id, 'archive'),
    },
    isTurnInput: isConversationTurnInputMessage,
  })
  const packed = packDesktopConversationMessages(messages, [
    {
      threadId: 'child',
      messages: [
        {
          id: 'child-message',
          role: 'assistant',
          timestamp: 0,
          blocks: [{ type: 'text', text: 'CHILD_PRIVATE_RECORD' }],
        },
      ],
    },
  ])
  await history.saveSession('chat', {
    version: ChatSessionStorageVersion,
    session: {
      id: 'chat',
      activeBranchId: DEFAULT_ACTIVE_BRANCH_ID,
      messageRunMarkers: messages
        .filter((message) => message.role === 'assistant')
        .map((message) => ({
          messageId: message.id,
          status: 'completed',
          timestamp: message.timestamp,
        })),
    },
    timeline: {
      key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
      messages: packed.messages,
      messagePaging: null,
    },
    payloads: packed.payloads,
    workerThreads: packed.workerThreads,
  })
  return {
    root,
    history,
    service: new ConversationHandoffService(history, new ConversationHandoffFiles()),
  }
}

function user(id: string, text = '用户需求'): ProductConversationMessage {
  return {
    id,
    role: 'user',
    conversationKind: 'turn-input',
    timestamp: 1,
    blocks: [{ type: 'text', text }],
  }
}

async function archive(path: string): Promise<HandoffMessage[]> {
  const text = await readFile(path, 'utf8')
  return JSON.parse(text.slice(text.indexOf('```json\n') + 8, text.lastIndexOf('\n```')))
}

test('交接仅包含可见正文与交付资料，图片和小部件可由新上下文实际读取', async () => {
  const image = {
    ...user('image'),
    serialized: {
      role: 'user' as const,
      textBlocks: ['RAW_SERIALIZED_TEXT'],
      toolCalls: [
        { toolCallId: 'secret', toolName: 'private', args: { secret: 'PRIVATE_TOOL_ARGUMENT' } },
      ],
      imageAttachments: [
        {
          id: 'clipboard',
          kind: 'image' as const,
          filename: 'clipboard.png',
          mediaType: 'image/png',
          data: Buffer.from('image-bytes').toString('base64'),
          size: 11,
        },
      ],
    },
  }
  const f = await fixture([
    image,
    {
      id: 'answer',
      role: 'assistant',
      timestamp: 2,
      blocks: [
        { type: 'text', text: '已确认的结果' },
        { type: 'text', text: 'UNACCEPTED_PREVIEW', preview: true },
        { type: 'thinking', text: 'PRIVATE_REASONING' },
        {
          type: 'tool-call',
          toolCallId: 'hidden',
          toolName: 'private',
          args: {},
          result: 'PRIVATE_RESULT',
        },
        { type: 'widget', id: 'report', title: '报告', height: 200, code: '<p>交付结果</p>' },
        {
          type: 'assistant-generated-file',
          id: 'data',
          filename: 'data.csv',
          mediaType: 'text/csv',
          data: 'a,b',
          size: 3,
        },
        {
          type: 'assistant-source',
          id: 'source',
          sourceType: 'url',
          title: '参考资料',
          url: 'https://example.com/article',
        },
      ],
    },
    user('current', 'CURRENT_INPUT_SENT_SEPARATELY'),
  ])
  const result = await f.service.create('chat', f.root, 'current', new AbortController().signal)
  expect(result).not.toBeNull()
  const messages = await archive(result!.path)
  expect(messages.map(({ id }) => id)).toEqual(['image', 'answer'])
  expect(messages[1].text).toContain('已确认的结果')
  expect(messages[1].text).toContain('https://example.com/article')
  expect(await readFile(messages[0].files[0].path, 'utf8')).toBe('image-bytes')
  expect(await readFile(messages[1].files[0].path, 'utf8')).toBe('<p>交付结果</p>')
  expect(JSON.parse(await readFile(messages[1].files[1].path, 'utf8'))).toEqual({
    filename: 'data.csv',
    mediaType: 'text/csv',
    data: 'a,b',
  })
  const delivered = JSON.stringify({ messages, summary: result!.summary })
  for (const hidden of [
    'PRIVATE_',
    'RAW_SERIALIZED_TEXT',
    'UNACCEPTED_PREVIEW',
    'CURRENT_INPUT_SENT_SEPARATELY',
    'CHILD_PRIVATE_RECORD',
  ])
    expect(delivered).not.toContain(hidden)
})

test('分页按原先顺序保留完整可见历史，常驻摘要保持有界', async () => {
  const messages = Array.from({ length: 91 }, (_, index) =>
    user(`m-${index}`, `${index}: ${'资料'.repeat(800)}`)
  )
  const f = await fixture(messages)
  const result = await f.service.create('chat', f.root, null, new AbortController().signal)
  expect((await archive(result!.path)).map(({ id }) => id)).toEqual(messages.map(({ id }) => id))
  expect(result!.summary.length).toBeLessThanOrEqual(6000)
  expect((await readFile(result!.path, 'utf8')).length).toBeGreaterThan(100_000)
})

test('分支交接通过自身冻结历史读取，排除后续回答与内部思考', async () => {
  const f = await fixture([
    user('first', '从这里继续'),
    {
      id: 'answer',
      role: 'assistant',
      timestamp: 2,
      blocks: [
        { type: 'thinking', text: 'PRIVATE_BRANCH_REASONING' },
        { type: 'text', text: '分叉回答' },
      ],
    },
    { ...user('later', '分叉后才说的话'), timestamp: 3 },
  ])
  const branch = await f.history.forkSession('chat', 'answer')
  await f.history.deleteSession('chat')
  const signal = new AbortController().signal
  const handoff = await f.service.createForFork(branch.sessionId, signal)
  expect(handoff).toEqual({ prefixEnd: 2, summary: 'user: 从这里继续\n\nassistant: 分叉回答' })
  expect(await f.service.readForkHistory(branch.sessionId, 2, 2, signal)).toEqual({
    beforeIndex: null,
    messages: [
      { role: 'user', text: '从这里继续' },
      { role: 'assistant', text: '分叉回答' },
    ],
  })
})

test('没有可见资料时不制造交接，取消和读盘失败直接结束', async () => {
  const f = await fixture([])
  expect(await f.service.create('chat', f.root, null, new AbortController().signal)).toBeNull()
  await expect(f.service.create('chat', f.root, null, AbortSignal.abort())).rejects.toBeDefined()
  const failed = new ConversationHandoffService(
    {
      getForkMessageCount: async () => 0,
      loadOlderMessages: async () => {
        throw new Error('disk failure')
      },
    },
    new ConversationHandoffFiles()
  )
  await expect(failed.create('chat', f.root, null, new AbortController().signal)).rejects.toThrow(
    'disk failure'
  )
})
