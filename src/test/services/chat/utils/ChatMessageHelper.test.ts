/**
 * @test-meta
 * title: 聊天消息辅助逻辑
 * summary: 服务 · 聊天：验证聊天消息辅助逻辑的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatMessageHelper } from '@velaros/agent-runtime'

import type { SerializedMessage } from '@velaros/core/types'

import { AppError } from '@velaros/core/error'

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

test('toModelMessages compacts large tool-call inputs before provider history', () => {
  const helper = new ChatMessageHelper()
  const content = '# Generated\n\n'.repeat(1_000)
  const messages: SerializedMessage[] = [
    {
      role: 'assistant',
      textBlocks: ['created'],
      toolCalls: [
        {
          toolCallId: 'tool-file',
          toolName: 'write_file',
          args: {
            path: '/tmp/generated.md',
            content,
          },
          serializedResult: '{"path":"/tmp/generated.md"}',
        },
      ],
    },
  ]

  const modelMessages = helper.toModelMessages(messages)
  const assistantMessage = modelMessages[0] as {
    role: 'assistant'
    content: Array<{ type: string; input?: Record<string, unknown> }>
  }
  const toolCall = assistantMessage.content.find((part) => part.type === 'tool-call')

  assert.equal(toolCall?.input?.path, '/tmp/generated.md')
  assert.notEqual(toolCall?.input?.content, content)
  assert.match(String(toolCall?.input?.content), /omitted \d+ chars from "content"/)
  assert.ok(JSON.stringify(toolCall?.input).length < 2_000)
})

test('toModelMessages dedupes replayed assistant content before provider history', () => {
  const helper = new ChatMessageHelper()
  const messages: SerializedMessage[] = [
    {
      role: 'assistant',
      textBlocks: ['first', 'second', 'first', 'second'],
      toolCalls: [
        {
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          args: { cmd: 'pwd' },
          serializedResult: '{"stdout":"old"}',
        },
        {
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          args: { cmd: 'pwd' },
          serializedResult: '{"stdout":"new"}',
        },
      ],
    },
  ]

  const modelMessages = helper.toModelMessages(messages)
  const assistantMessage = modelMessages[0] as {
    content: Array<{ type: string; text?: string; toolCallId?: string }>
  }
  const toolMessage = modelMessages[1] as {
    content: Array<{ toolCallId?: string; output?: { value?: string } }>
  }

  assert.deepEqual(
    assistantMessage.content.filter((part) => part.type === 'text').map((part) => part.text),
    ['first', 'second'],
  )
  assert.equal(
    assistantMessage.content.filter((part) => part.type === 'tool-call').length,
    1,
  )
  assert.equal(toolMessage.content.length, 1)
  assert.equal(toolMessage.content[0]?.toolCallId, 'tool-dup')
  assert.equal(toolMessage.content[0]?.output?.value, '{"stdout":"new"}')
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
    (error: any) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('serializedResult'),
  )
})
