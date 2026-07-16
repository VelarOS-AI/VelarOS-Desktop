import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SystemLocalAttachmentFileResult } from '@velaros/core/types'

import {
  buildLightEditorTab,
  resolveOfficePreviewKind,
  saveLightEditorTab,
} from '../../../../../../src/renderer/src/features/workbench/models/lightEditorModel'

function createLocalFile(
  path: string,
  data: Uint8Array,
  mediaType = 'application/octet-stream'
): SystemLocalAttachmentFileResult {
  return {
    path,
    name: path.split('/').at(-1) ?? path,
    mediaType,
    size: data.byteLength,
    lastModified: 123,
    data,
  }
}

void describe('light editor Office preview routing', () => {
  void test('keeps docx, xlsx, and pptx as binary previews instead of decoding ZIP bytes', () => {
    const bytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 255])

    for (const kind of ['docx', 'xlsx', 'pptx'] as const) {
      const tab = buildLightEditorTab(createLocalFile(`/tmp/sample.${kind}`, bytes))

      assert.equal(tab.content, '')
      assert.equal(tab.officePreview?.kind, kind)
      assert.deepEqual(new Uint8Array(tab.officePreview?.buffer ?? new ArrayBuffer(0)), bytes)
    }
  })

  void test('uses OpenXML MIME types when a path has no useful extension', () => {
    assert.equal(
      resolveOfficePreviewKind(
        '/tmp/download',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ),
      'docx'
    )
    assert.equal(
      resolveOfficePreviewKind(
        '/tmp/download',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      ),
      'xlsx'
    )
    assert.equal(
      resolveOfficePreviewKind(
        '/tmp/download',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      ),
      'pptx'
    )
  })

  void test('preserves the existing UTF-8 text preview path', () => {
    const tab = buildLightEditorTab(
      createLocalFile('/tmp/readme.txt', new TextEncoder().encode('hello\nworld'), 'text/plain')
    )

    assert.equal(tab.content, 'hello\nworld')
    assert.equal(tab.totalLines, 2)
    assert.equal(tab.officePreview, undefined)
  })

  void test('never writes an Office preview back through the text save contract', async () => {
    const tab = buildLightEditorTab(
      createLocalFile('/tmp/sample.pptx', Uint8Array.from([0x50, 0x4b, 0x03, 0x04]))
    )
    let invoked = false

    await assert.rejects(
      saveLightEditorTab(tab, {
        saveWorkbenchFile: async () => {
          invoked = true
          throw new Error('unexpected save')
        },
        writeLocalAttachmentFile: async () => {
          invoked = true
          throw new Error('unexpected save')
        },
      }),
      /Office 预览为只读内容/
    )
    assert.equal(invoked, false)
  })
})
