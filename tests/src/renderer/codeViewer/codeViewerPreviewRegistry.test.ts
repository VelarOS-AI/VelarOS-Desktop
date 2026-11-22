import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  getCodeViewerPreviewRenderer,
  resolveCodeViewerPreviewRenderer,
} from '../../../../src/renderer/src/features/codeViewer/codeViewerPreviewRegistry'

void describe('code viewer preview renderers', () => {
  void test('previews Office documents by extension or media type', () => {
    assert.equal(resolveCodeViewerPreviewRenderer('/tmp/report.DOCX')?.id, 'office')
    assert.equal(
      resolveCodeViewerPreviewRenderer(
        '/tmp/download',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )?.id,
      'office'
    )
    assert.equal(getCodeViewerPreviewRenderer('office')?.id, 'office')
  })

  void test('recognizes image formats and prefers the file extension to the media type', () => {
    assert.equal(resolveCodeViewerPreviewRenderer('C:\\assets\\image.PNG')?.id, 'image')
    assert.equal(resolveCodeViewerPreviewRenderer('/tmp/download', 'image/webp')?.id, 'image')
    assert.equal(
      resolveCodeViewerPreviewRenderer('/tmp/diagram.svg', 'application/msword')?.id,
      'image'
    )
    assert.equal(resolveCodeViewerPreviewRenderer('/tmp/report.docx', 'image/png')?.id, 'office')
    assert.equal(
      resolveCodeViewerPreviewRenderer('/tmp/source.psd', 'image/vnd.adobe.photoshop'),
      null
    )
  })

  void test('leaves other files to the default preview chain', () => {
    assert.equal(resolveCodeViewerPreviewRenderer('/tmp/notes.md', 'text/markdown'), null)
    assert.equal(getCodeViewerPreviewRenderer('missing'), null)
  })
})
