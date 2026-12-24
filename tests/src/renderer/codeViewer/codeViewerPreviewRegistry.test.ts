import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  previewRenderers,
  resolvePreviewCandidates,
} from '../../../../src/renderer/src/features/codeViewer/codeViewerPreviewRegistry'

const resolve = (path: string, mediaType = '') =>
  resolvePreviewCandidates(path, mediaType, previewRenderers).candidates.map((item) => item.id)
void test('project files prefer extensions, use attachment MIME when available and leave text to its editor', () => {
  assert.deepEqual(resolve('/tmp/report.DOCX'), ['office'])
  assert.deepEqual(resolve('C:\\assets\\image.PNG'), ['image'])
  assert.deepEqual(resolve('/tmp/report.docx', 'image/png'), ['office'])
  assert.deepEqual(resolve('/tmp/diagram.svg', 'application/msword'), ['image'])
  assert.deepEqual(resolve('/tmp/download', 'IMAGE/WEBP; charset=binary'), ['image'])
  assert.deepEqual(
    resolve('/tmp/download', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    ['office']
  )
  assert.deepEqual(resolve('notes.md', 'text/markdown'), [])
  assert.deepEqual(resolve('source.psd', 'image/vnd.adobe.photoshop'), [])
})
void test('equal matches need a user choice and retain the same order across installs', () => {
  const image = previewRenderers.find((item) => item.id === 'image')!
  const a = { ...image, id: 'a:image' },
    b = { ...image, id: 'b:image' }
  for (const installed of [
    [a, b],
    [b, a],
  ]) {
    for (const [path, mime, key] of [
      ['picture.png', '', 'ext:png'],
      ['download', 'image/png', 'mime:image/png'],
    ]) {
      const resolve = (preference: string) =>
        resolvePreviewCandidates(path!, mime!, installed, { [key!]: preference })
      assert.deepEqual(
        resolve('missing').candidates.map((item) => item.id),
        [a.id, b.id]
      )
      assert.equal(resolve('missing').preferred, undefined)
      assert.equal(resolve(b.id).preferred, b)
      assert.equal(resolve(b.id).typeKey, key)
    }
  }
  assert.equal(
    resolvePreviewCandidates('report.docx', 'image/png', previewRenderers, { 'ext:docx': 'image' })
      .preferred?.id,
    'image'
  )
  assert.deepEqual(
    resolvePreviewCandidates('picture.png', 'image/png', [b], { 'ext:png': a.id }).candidates,
    [b]
  )
})
