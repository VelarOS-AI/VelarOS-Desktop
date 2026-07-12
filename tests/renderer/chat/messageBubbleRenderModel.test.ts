import { describe, expect, test } from 'bun:test'

import {
  getLastTextSegmentKey,
  isAssistantTextRevealComplete,
  shouldShowAssistantGeneratedArtifacts,
  shouldShowAssistantTailRunMarker,
} from '../../../src/renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import type { ToolRenderSegment } from '../../../src/renderer/src/utils/tool/toolCallRenderGrouping.utils'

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

describe('assistant body reveal completion', () => {
  test('does not report final completion while the message stream is still active', () => {
    expect(
      isAssistantTextRevealComplete({
        isStreaming: true,
        targetText: 'current text',
        visibleText: 'current text',
      })
    ).toBe(false)
  })

  test('reports completion only after the stream ends and visible text reaches the target', () => {
    expect(
      isAssistantTextRevealComplete({
        isStreaming: false,
        targetText: 'final text',
        visibleText: 'final',
      })
    ).toBe(false)
    expect(
      isAssistantTextRevealComplete({
        isStreaming: false,
        targetText: 'final text',
        visibleText: 'final text',
      })
    ).toBe(true)
  })

  test('keeps tracking the last body text when a non-text segment is appended after it', () => {
    const segments: ToolRenderSegment[] = [
      { kind: 'block', key: 'text:answer', block: { type: 'text', text: 'answer' } },
      { kind: 'block', key: 'thinking:tail', block: { type: 'thinking', text: 'tail' } },
    ]

    expect(getLastTextSegmentKey(segments)).toBe('text:answer')
  })
})

describe('assistant tail run marker visibility', () => {
  test('waits for final body reveal before showing the completed checkmark', () => {
    expect(
      shouldShowAssistantTailRunMarker({
        isStreaming: false,
        isTextRevealComplete: false,
        runMarker: { status: 'completed' },
      })
    ).toBe(false)
    expect(
      shouldShowAssistantTailRunMarker({
        isStreaming: false,
        isTextRevealComplete: true,
        runMarker: { status: 'completed' },
      })
    ).toBe(true)
  })
})
