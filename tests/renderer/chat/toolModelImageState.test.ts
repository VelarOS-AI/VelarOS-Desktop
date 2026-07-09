import { describe, expect, test } from 'bun:test'

import type { ChatMessage } from '../../../packages/core/src/types'
import type { ChatSession } from '../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { applyToolResultToSession } from '../../../src/renderer/src/hooks/chat/state/stream/chatStreamToolState'

function createSessionWithToolBlock(): ChatSession {
  const message: ChatMessage = {
    id: 'assistant-message-1',
    role: 'assistant',
    timestamp: 1000,
    blocks: [
      {
        type: 'tool-call',
        toolCallId: 'tool-call-1',
        toolName: 'view_image',
        args: { path: '/tmp/image.png' },
        isRunning: true,
      },
    ],
  }

  return {
    id: 'session-1',
    messages: [message],
    runtime: {
      activeTurn: 1,
      evidenceLedger: [],
      isContextCompacting: false,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
    },
    trace: [
      {
        id: 'trace-1',
        kind: 'tool-start',
        timestamp: 900,
        turn: 1,
        toolCallId: 'tool-call-1',
        toolName: 'view_image',
      },
    ],
    workspaceVersion: 0,
  } as ChatSession
}

describe('tool model image stream state', () => {
  test('stores model-facing image data on the completed tool block', () => {
    const nextSession = applyToolResultToSession(createSessionWithToolBlock(), {
      toolCallId: 'tool-call-1',
      result: { path: '/tmp/image.png', width: 320, height: 200 },
      modelImage: {
        data: 'image-base64',
        mediaType: 'image/png',
      },
    } as Parameters<typeof applyToolResultToSession>[1])

    expect(nextSession.messages[0]?.blocks[0]).toMatchObject({
      type: 'tool-call',
      toolCallId: 'tool-call-1',
      isRunning: false,
      modelImage: {
        data: 'image-base64',
        mediaType: 'image/png',
      },
    })
  })
})
