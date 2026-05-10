import assert from 'node:assert/strict'
import { test } from 'bun:test'
import type { ModelMessage } from 'ai'
import { AppError } from '../../../../shared/error'
import {
  assertValidModelHistoryForProvider,
  validateModelHistoryForProvider,
} from '../../../../main/agent/utils/modelHistoryValidation'

test('validateModelHistoryForProvider accepts paired assistant tool calls and tool results', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '读取项目结构',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          input: { cmd: 'pwd' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          output: {
            type: 'text',
            value: '{"stdout":"/repo"}',
          },
        },
      ],
    },
    {
      role: 'assistant',
      content: '完成。',
    },
  ]

  assert.deepEqual(validateModelHistoryForProvider(history), {
    valid: true,
    issues: [],
  })
})

test('validateModelHistoryForProvider rejects duplicate tool-call and tool-result ids', () => {
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          input: { cmd: 'pwd' },
        },
        {
          type: 'tool-call',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          input: { cmd: 'pwd' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          output: { type: 'text', value: '{"stdout":"one"}' },
        },
        {
          type: 'tool-result',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          output: { type: 'text', value: '{"stdout":"two"}' },
        },
      ],
    },
  ]

  const validation = validateModelHistoryForProvider(history)

  assert.equal(validation.valid, false)
  assert.ok(validation.issues.some((issue) => issue.message.includes('重复 replay 同一个 tool-call')))
  assert.ok(validation.issues.some((issue) => issue.message.includes('重复 replay 同一个 tool-result')))
})

test('assertValidModelHistoryForProvider rejects missing tool results before send', () => {
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-missing',
          toolName: 'read_file',
          input: { path: 'README.md' },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  assert.throws(
    () => assertValidModelHistoryForProvider(history, { phase: 'stream', turn: 2 }),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('模型上下文本地校验失败') &&
      error.message.includes('缺少紧随其后的 tool-result'),
  )
})

test('validateModelHistoryForProvider rejects orphan tool results', () => {
  const history: ModelMessage[] = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-orphan',
          toolName: 'run_command',
          output: { type: 'text', value: '{"stdout":"orphan"}' },
        },
      ],
    },
  ]

  const validation = validateModelHistoryForProvider(history)

  assert.equal(validation.valid, false)
  assert.ok(validation.issues.some((issue) => issue.message.includes('孤儿 tool-result')))
  assert.ok(validation.issues.some((issue) => issue.message.includes('没有匹配的待处理 tool-call')))
})
