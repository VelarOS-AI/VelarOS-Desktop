/**
 * @test-meta
 * title: 聊天编辑器工具函数
 * summary: 渲染层 · 工具函数工具函数：聊天编辑器的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildComposerMessage,
  getChatMessageComposerDraftText,
  getChatMessageComposerRestorableAttachments,
} from '../../../renderer/src/utils/chat/chatComposer.utils'
import {
  ChatComposerImageMaxBytesPerFile,
  ChatComposerImageMaxBytesTotal,
  getChatComposerDraftLimitViolation,
} from '../../../renderer/src/utils/chat/chatComposerLimits'
import type { ChatMessage } from '../../../shared/types'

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

test('buildComposerMessage sends regular files as paths and metadata only', async () => {
  const file = new File(['do not inline this content'], 'large.txt', {
    type: 'text/plain',
  })
  Object.defineProperty(file, 'path', {
    configurable: true,
    value: '/tmp/large.txt',
  })

  const violation = getChatComposerDraftLimitViolation({ input: '', files: [file] })
  const submission = await buildComposerMessage('', [file], 'zh-CN')
  const text = submission.serialized.textBlocks.join('\n')

  assert.equal(violation, null)
  assert.match(text, /\/tmp\/large\.txt/)
  assert.doesNotMatch(text, /do not inline this content/)
})

test('getChatComposerDraftLimitViolation rejects oversized images', () => {
  const file = new File([new Uint8Array(ChatComposerImageMaxBytesPerFile + 1)], 'large.png', {
    type: 'image/png',
  })

  const violation = getChatComposerDraftLimitViolation({ input: '', files: [file] })

  assert.equal(violation?.kind, 'image-file')
  assert.equal(violation?.maxBytes, ChatComposerImageMaxBytesPerFile)
})

test('getChatComposerDraftLimitViolation rejects oversized image totals', () => {
  const imageSize = Math.floor(ChatComposerImageMaxBytesTotal / 3) + 1
  const files = [1, 2, 3].map(
    (index) =>
      new File([new Uint8Array(imageSize)], `image-${index}.png`, {
        type: 'image/png',
      })
  )

  const violation = getChatComposerDraftLimitViolation({ input: '', files })

  assert.equal(violation?.kind, 'image-total')
  assert.equal(violation?.maxBytes, ChatComposerImageMaxBytesTotal)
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
