import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildComposerMessage,
  getChatMessageComposerDraftText,
  getChatMessageComposerRestorableAttachments,
} from '../../../renderer/src/utils/chat/chatComposer.utils'
import type { ChatMessage } from '../../../shared/types'

import '../../../shared/extensions'

function createMessage(role: ChatMessage['role'], blocks: ChatMessage['blocks']): ChatMessage {
  return {
    id: `${role}-1`,
    role,
    blocks,
    timestamp: 1,
  }
}

test('getChatMessageComposerDraftText restores visible user text blocks', () => {
  const message = createMessage('user', [
    { type: 'text', text: '  第一段  ' },
    { type: 'thinking', text: 'hidden' },
    { type: 'text', text: '\n\n' },
    { type: 'text', text: '第二段\n' },
  ])

  assert.equal(getChatMessageComposerDraftText(message), '第一段\n\n第二段')
})

test('getChatMessageComposerDraftText ignores non-user messages', () => {
  const message = createMessage('assistant', [{ type: 'text', text: '不要恢复' }])

  assert.equal(getChatMessageComposerDraftText(message), '')
})

test('buildComposerMessage records local file paths for rewind restore', async () => {
  const file = new File(['hello'], 'note.txt', {
    type: 'text/plain',
    lastModified: 1234,
  })
  Object.defineProperty(file, 'path', {
    configurable: true,
    value: '/tmp/note.txt',
  })

  const submission = await buildComposerMessage('', [file], 'zh-CN')
  const attachment = submission.attachments[0]

  assert.equal(attachment?.path, '/tmp/note.txt')
  assert.equal(attachment?.lastModified, 1234)
})

test('getChatMessageComposerRestorableAttachments returns user attachments with paths', () => {
  const message: ChatMessage = {
    ...createMessage('user', []),
    attachments: [
      {
        id: 'file-1',
        kind: 'file',
        name: 'note.txt',
        mediaType: 'text/plain',
        size: 5,
        path: '/tmp/note.txt',
        lastModified: 1234,
      },
      {
        id: 'file-2',
        kind: 'image',
        name: 'pasted.png',
        mediaType: 'image/png',
        size: 10,
      },
    ],
  }

  assert.deepEqual(
    getChatMessageComposerRestorableAttachments(message).map((attachment) => attachment.id),
    ['file-1']
  )
  assert.deepEqual(getChatMessageComposerRestorableAttachments(createMessage('assistant', [])), [])
})
