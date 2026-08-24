import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { CodeViewerPreviewRendererRegistry } from '../../../../../src/renderer/src/features/codeViewer/codeViewerPreviewRegistry'

void describe('Code Viewer Mod preview lifecycle', () => {
  void test('removes a registered preview from both lookup paths while its owner is inactive', () => {
    let active = false
    const registration = {
      id: 'test.mod-lifecycle-preview',
      extensions: ['lifecycle-preview'],
      isAvailable: () => active,
      component: () => null,
    }
    CodeViewerPreviewRendererRegistry.register(registration)

    assert.equal(CodeViewerPreviewRendererRegistry.resolve('/tmp/example.lifecycle-preview'), null)
    assert.equal(CodeViewerPreviewRendererRegistry.get(registration.id), null)

    active = true
    assert.equal(
      CodeViewerPreviewRendererRegistry.resolve('/tmp/example.lifecycle-preview')?.id,
      registration.id
    )
    assert.equal(CodeViewerPreviewRendererRegistry.get(registration.id)?.id, registration.id)

    active = false
    assert.equal(CodeViewerPreviewRendererRegistry.get(registration.id), null)
  })
})
