import { describe, expect, test } from 'bun:test'

import { shouldShowAssistantGeneratedArtifacts } from '../../../src/renderer/src/components/chat/conversation/models/messageBubbleRenderModel'

describe('assistant generated artifact visibility', () => {
  test('waits for completed body text reveal after the run is completed', () => {
    expect(
      shouldShowAssistantGeneratedArtifacts({
        isStreaming: false,
        isTextRevealComplete: false,
        runMarker: { status: 'completed' },
      })
    ).toBe(false)
  })

  test('shows artifacts after the run and body text reveal are both complete', () => {
    expect(
      shouldShowAssistantGeneratedArtifacts({
        isStreaming: false,
        isTextRevealComplete: true,
        runMarker: { status: 'completed' },
      })
    ).toBe(true)
  })
})
