import { describe, expect, test } from 'bun:test'

import { chatStreamProtocol } from '../../packages/core/src/chat-stream'

describe('chat stream protocol model images', () => {
  test('forwards model-facing tool images to renderer tool-result events', () => {
    const bridged = chatStreamProtocol.bridgeAgentEvent(
      {
        type: 'tool-done',
        toolCallId: 'tool-call-1',
        result: { width: 320, height: 200 },
        modelImage: {
          data: 'image-base64',
          mediaType: 'image/png',
        },
      },
      {
        toSerializedError: (payload) => ({
          code: payload.code ?? 'UNKNOWN',
          message: payload.message,
          context: payload.context,
        }),
      }
    )

    expect(bridged.outputs).toEqual([
      {
        kind: 'events',
        events: [
          {
            type: 'tool-result',
            payload: {
              toolCallId: 'tool-call-1',
              result: { width: 320, height: 200 },
              error: undefined,
              effects: undefined,
              evidence: undefined,
              modelImage: {
                data: 'image-base64',
                mediaType: 'image/png',
              },
            },
          },
        ],
      },
    ])
  })
})
