import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isArray } from '@velaros-ai/core'
import { isChatPersistedMessageEnvelope } from '@velaros/ipc'
import { ChatSaveSessionStateRequestSchema } from '../../../../../../packages/ipc/src/sidecarChannelSchemas'

import { projectPersistedMessageForKernelRetrieval } from '../../../../../../src/main/storage/chat/RetrievalStateStoreAdapter'
import {
  createDesktopChatTimelineSnapshot,
  restoreDesktopConversationMessages,
} from '../../../../../../src/shared/conversation/DesktopChatPersistenceAdapter'
import type { ProductConversationMessage } from '../../../../../../src/shared/conversation/ProductConversation'

const productMessage: ProductConversationMessage = {
  id: 'message-1',
  role: 'assistant',
  blocks: [
    { type: 'text', text: 'Workspace access is ready.' },
    {
      type: 'project-auto-approval',
      notice: {
        id: 'approval-1',
        path: '/workspace/project',
        reason: 'The user opened this project.',
        action: 'mutation',
        message: 'Project mutations are enabled.',
        approvedAt: 42,
      },
    },
  ],
  timestamp: 43,
}

void describe('product-neutral chat persistence timeline', () => {
  void test('round-trips Desktop product blocks without projection or loss', () => {
    const timeline = createDesktopChatTimelineSnapshot('branch:main', [productMessage], null)
    assert.strictEqual(timeline.messages[0], productMessage)

    const parsed = JSON.parse(JSON.stringify(timeline.messages)) as unknown
    assert.equal(isArray(parsed), true)
    if (!isArray(parsed)) throw new Error('serialized timeline must contain an array')

    const envelopes = parsed.filter(isChatPersistedMessageEnvelope)
    assert.equal(envelopes.length, 1)
    const [restored] = restoreDesktopConversationMessages(envelopes)
    assert.deepEqual(restored, productMessage)
    assert.equal(restored?.blocks[1]?.type, 'project-auto-approval')
  })

  void test('keeps product blocks in storage while exposing only common blocks to Kernel retrieval', () => {
    const envelope = createDesktopChatTimelineSnapshot('branch:main', [productMessage], null)
      .messages[0]
    if (!envelope) throw new Error('timeline message is required')

    const retrievalMessage = projectPersistedMessageForKernelRetrieval(envelope)
    assert.deepEqual(retrievalMessage.blocks, [
      { type: 'text', text: 'Workspace access is ready.' },
    ])
    assert.equal(productMessage.blocks[1]?.type, 'project-auto-approval')
  })

  void test('fails explicitly instead of silently dropping an unknown product block', () => {
    const unknownEnvelope = {
      id: 'message-unknown',
      role: 'assistant',
      blocks: [{ type: 'future-product-block', payload: { intact: true } }],
      timestamp: 44,
    }
    assert.equal(isChatPersistedMessageEnvelope(unknownEnvelope), true)
    assert.throws(
      () => restoreDesktopConversationMessages([unknownEnvelope]),
      /Unsupported persisted Desktop conversation message envelope/
    )
  })

  void test('keeps attachment extensions opaque across the sidecar persistence boundary', () => {
    const userMessage = {
      id: 'message-with-image',
      role: 'user',
      blocks: [{ type: 'text', text: 'Review this image.' }],
      attachments: [
        {
          id: 'image-1',
          kind: 'image',
          name: 'screen.png',
          mediaType: 'image/png',
          size: 3,
        },
      ],
      serialized: {
        role: 'user',
        textBlocks: ['Review this image.'],
        imageAttachments: [
          {
            id: 'image-1',
            kind: 'image',
            filename: 'screen.png',
            mediaType: 'image/png',
            data: 'AQID',
            size: 3,
          },
        ],
        toolCalls: [],
      },
      timestamp: 45,
    }
    const parsed = ChatSaveSessionStateRequestSchema.parse({
      sessionId: 'session-1',
      snapshot: {
        version: 1,
        session: { id: 'session-1', activeBranchId: 'main' },
        timelines: [{ key: 'branch:main', messages: [userMessage] }],
      },
    })

    assert.deepEqual(parsed.snapshot?.timelines[0]?.messages[0], userMessage)
  })
})
