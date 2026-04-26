import assert from 'node:assert/strict'
import test from 'node:test'
import { AppError } from '../../../../shared/error'
import type { SerializedMessage } from '@shared/types'
import { ChatMessageHelper } from '../../../../main/services/chat/utils/ChatMessageHelper'

test('toModelMessages reuses serialized tool results from transport payload', () => {
  const helper = new ChatMessageHelper()
  const messages: SerializedMessage[] = [
    {
      role: 'assistant',
      textBlocks: ['done'],
      toolCalls: [
        {
          toolCallId: 'tool-1',
          toolName: 'run_command',
          args: { cmd: 'pwd' },
          serializedResult: '{"stdout":"ok"}',
        },
      ],
    },
  ]

  const modelMessages = helper.toModelMessages(messages)
  assert.equal(modelMessages.length, 2)
  assert.deepEqual(modelMessages[1], {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: 'tool-1',
        toolName: 'run_command',
        output: { type: 'text', value: '{"stdout":"ok"}' },
      },
    ],
  })
})

test('toModelMessages rejects tool results without serializedResult', () => {
  const helper = new ChatMessageHelper()
  const messages: SerializedMessage[] = [
    {
      role: 'assistant',
      textBlocks: [],
      toolCalls: [
        {
          toolCallId: 'tool-2',
          toolName: 'run_command',
          args: { cmd: 'cat huge.log' },
        },
      ],
    },
  ]

  assert.throws(
    () => helper.toModelMessages(messages),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('serializedResult'),
  )
})
