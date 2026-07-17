import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveHtmlArtifactPresentation } from '../../../../../../src/renderer/src/components/chat/conversation/artifacts/htmlArtifactPresentation'

void describe('HTML artifact presentation lifecycle', () => {
  void test('keeps streaming output out of the inline artifact surface', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: true,
        isStreaming: true,
      }),
      { inline: 'loading' }
    )
  })

  void test('keeps an empty completed artifact in the inline loading state', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: false,
        isStreaming: false,
      }),
      { inline: 'loading' }
    )
  })

  void test('mounts the completed artifact inline independently from the fullscreen layer', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: true,
        isStreaming: false,
      }),
      { inline: 'artifact' }
    )
  })
})
