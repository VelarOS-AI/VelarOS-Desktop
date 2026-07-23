import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  dismissHtmlArtifactGenerationLayer,
  dismissHtmlArtifactGenerationLayerOnUnmount,
  resolveHtmlArtifactPresentation,
  restoreHtmlArtifactGenerationLayer,
  wasHtmlArtifactGenerationLayerDismissed,
} from '../../../../../../apps/desktop/src/renderer/src/components/chat/conversation/artifacts/htmlArtifactPresentation'

void describe('HTML artifact presentation lifecycle', () => {
  void test('keeps streaming output out of the inline artifact surface', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: true,
        isGenerationLayerOpen: true,
        isStreaming: true,
      }),
      { inline: 'loading' }
    )
  })

  void test('keeps a dismissed streaming artifact in a fixed inline preview surface', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: true,
        isGenerationLayerOpen: false,
        isStreaming: true,
      }),
      { inline: 'streaming-preview' }
    )
  })

  void test('keeps the fixed inline preview surface before the first patch arrives', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: false,
        isGenerationLayerOpen: false,
        isStreaming: true,
      }),
      { inline: 'streaming-preview' }
    )
  })

  void test('remembers a streaming layer dismissal across conversation remounts', () => {
    const artifactId = 'remounted-streaming-artifact'
    restoreHtmlArtifactGenerationLayer(artifactId)
    assert.equal(wasHtmlArtifactGenerationLayerDismissed(artifactId), false)
    dismissHtmlArtifactGenerationLayer(artifactId)
    assert.equal(wasHtmlArtifactGenerationLayerDismissed(artifactId), true)
    restoreHtmlArtifactGenerationLayer(artifactId)
    assert.equal(wasHtmlArtifactGenerationLayerDismissed(artifactId), false)
  })

  void test('treats switching away from an open streaming layer as a dismissal', () => {
    const artifactId = 'streaming-artifact-switched-away'
    restoreHtmlArtifactGenerationLayer(artifactId)
    dismissHtmlArtifactGenerationLayerOnUnmount({
      artifactId,
      isGenerationLayerOpen: true,
      isStreaming: true,
    })
    assert.equal(wasHtmlArtifactGenerationLayerDismissed(artifactId), true)
    restoreHtmlArtifactGenerationLayer(artifactId)
  })

  void test('keeps an empty completed artifact in the inline loading state', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: false,
        isGenerationLayerOpen: false,
        isStreaming: false,
      }),
      { inline: 'loading' }
    )
  })

  void test('mounts the completed artifact inline independently from the fullscreen layer', () => {
    assert.deepEqual(
      resolveHtmlArtifactPresentation({
        hasRenderableArtifact: true,
        isGenerationLayerOpen: false,
        isStreaming: false,
      }),
      { inline: 'artifact' }
    )
  })
})
