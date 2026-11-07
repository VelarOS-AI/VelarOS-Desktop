import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { buildComposerMessage } from '../../../../../src/renderer/src/utils/chat/chatComposer.utils'

void describe('chat composer attachment lifecycle', () => {
  void test('uses the Electron File-to-path bridge instead of the retired File.path field', async () => {
    const source = new File(['report'], 'report.txt', {
      type: 'text/plain',
      lastModified: 42,
    })
    Object.defineProperty(source, 'path', { value: '/retired/path.txt' })
    const submission = await buildComposerMessage('Review it', [source], 'en-US', [], {
      resolveFilePath: () => '/workspace/report.txt',
    })

    assert.equal(submission.attachments[0]?.path, '/workspace/report.txt')
    assert.match(submission.serialized.textBlocks[0] ?? '', /path: \/workspace\/report\.txt/)
  })
})
