import { describe, expect, test } from 'bun:test'

import { hasVisibleToolModelImages } from '../../../src/renderer/src/components/chat/conversation/tools/ToolModelImageGroup'

describe('tool model image group visibility', () => {
  test('shows generic model-facing tool images', () => {
    expect(
      hasVisibleToolModelImages([
        {
          type: 'tool-call',
          toolCallId: 'tool-call-1',
          toolName: 'view_image',
          args: { path: '/tmp/image.png' },
          result: { path: '/tmp/image.png' },
          modelImage: {
            data: 'image-base64',
            mediaType: 'image/png',
          },
        },
      ])
    ).toBe(true)
  })

  test('does not duplicate browser screenshot previews', () => {
    expect(
      hasVisibleToolModelImages([
        {
          type: 'tool-call',
          toolCallId: 'tool-call-1',
          toolName: 'browser_capture_screenshot',
          args: {},
          result: { path: '/tmp/browser.png' },
          modelImage: {
            data: 'image-base64',
            mediaType: 'image/png',
          },
        },
      ])
    ).toBe(false)
  })
})
