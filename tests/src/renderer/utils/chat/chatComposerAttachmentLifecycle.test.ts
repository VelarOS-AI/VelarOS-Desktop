import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  buildComposerMessage,
  mergeChatComposerFiles,
} from '../../../../../src/renderer/src/utils/chat/chatComposer.utils'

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

  void test('same-name images keep their own metadata and bytes after the real input merge', async () => {
    const red =
      '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><path fill="#ff0000" d="M0 0h1v1H0z"/></svg>'
    const blue = red.replace('#ff0000', '#0000ff')
    const first = new File([red], 'same.svg', { type: 'image/svg+xml', lastModified: 1 })
    const second = new File([blue], 'same.svg', { type: 'image/svg+xml', lastModified: 2 })
    const note = new File(['notes'], 'notes.txt', { type: 'text/plain' })
    assert.equal(first.size, second.size)
    const files = mergeChatComposerFiles([], [first, note, second, first])
    assert.deepEqual(files, [first, note, second])

    const submission = await buildComposerMessage('Compare these images', files, 'en-US')
    const images = submission.serialized.imageAttachments
    assert.ok(images)
    assert.equal(new Set(submission.attachments.map((attachment) => attachment.id)).size, 3)
    assert.deepEqual(
      submission.attachments.map((attachment) => attachment.kind),
      ['image', 'file', 'image']
    )
    assert.deepEqual(
      images.map((attachment) => attachment.id),
      [submission.attachments[0]!.id, submission.attachments[2]!.id]
    )
    assert.deepEqual(
      images.map((attachment) => atob(attachment.data)),
      [red, blue]
    )
  })

  void test('an image read failure rejects the message instead of publishing incomplete attachments', async () => {
    const source = new File(['unavailable'], 'missing.svg', { type: 'image/svg+xml' })
    const failure = new Error('Selected image is no longer readable')
    Object.defineProperty(source, 'arrayBuffer', { value: () => Promise.reject(failure) })
    await assert.rejects(
      buildComposerMessage('Read it', [source], 'en-US'),
      (error) => error === failure
    )
  })
})
