import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatMessage } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  buildComposerMessage,
  createChatComposerAttachmentReferenceFile,
  createChatComposerEmbeddedImageFile,
  getChatMessageComposerRestorableAttachments,
} from '../../../../../../src/renderer/src/utils/chat/chatComposer.utils'

void describe('chat composer attachment lifecycle', () => {
  void test('uses the Electron File-to-path bridge instead of the retired File.path field', async () => {
    const source = new File(['report'], 'report.txt', {
      type: 'text/plain',
      lastModified: 42,
    })
    const submission = await buildComposerMessage('Review it', [source], 'en-US', [], {
      resolveFilePath: () => '/workspace/report.txt',
    })

    assert.equal(submission.attachments[0]?.path, '/workspace/report.txt')
    assert.match(submission.serialized.textBlocks[0] ?? '', /path: \/workspace\/report\.txt/)
  })

  void test('restores path-backed large files as lightweight references', async () => {
    const attachment = {
      id: 'video-1',
      kind: 'file' as const,
      name: 'capture.mov',
      mediaType: 'video/quicktime',
      size: 984 * 1024 * 1024,
      path: '/workspace/capture.mov',
      lastModified: 43,
    }
    const restored = createChatComposerAttachmentReferenceFile(attachment)

    assert.equal(restored.name, attachment.name)
    assert.equal(restored.size, attachment.size)
    assert.equal(restored.lastModified, attachment.lastModified)
    assert.equal((restored as File & { path?: string }).path, attachment.path)
    assert.equal(new Uint8Array(await restored.arrayBuffer()).length, 0)
  })

  void test('restores pathless images from the persisted message payload after rewind', async () => {
    const message: ChatMessage = {
      id: 'message-1',
      role: 'user',
      conversationKind: 'turn-input',
      blocks: [{ type: 'text', text: 'Can you see it?' }],
      attachments: [
        {
          id: 'image-1',
          kind: 'image',
          name: 'screen.png',
          mediaType: 'image/png',
          size: 3,
          lastModified: 44,
        },
      ],
      serialized: {
        role: 'user',
        textBlocks: ['Can you see it?'],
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
      timestamp: 44,
    }
    const [plan] = getChatMessageComposerRestorableAttachments(message)
    assert.ok(plan?.serializedImage)

    const restored = createChatComposerEmbeddedImageFile(plan.attachment, plan.serializedImage)
    assert.equal(restored.name, 'screen.png')
    assert.equal(restored.type, 'image/png')
    assert.deepEqual(Array.from(new Uint8Array(await restored.arrayBuffer())), [1, 2, 3])
  })
})
