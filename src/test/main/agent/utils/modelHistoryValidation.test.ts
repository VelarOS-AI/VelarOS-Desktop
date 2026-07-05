/**
 * @test-meta
 * title: 模型历史校验
 * summary: 主进程 · 智能体：验证模型历史校验的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  assertValidModelHistoryForProvider,
  buildContextOSGeneratedAssistantMessage,
  createInternalFollowUpMessage,
  sanitizeHistoryForProvider,
  stripOrphanToolResultParts,
  validateModelHistoryForProvider,
} from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'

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

test('sanitizeHistoryForProvider backfills missing assistant tool-call names from paired results', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '读取文件',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: '',
          input: { path: 'README.md' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'read_file',
          output: {
            type: 'text',
            value: '{"content":"ok"}',
          },
        },
      ],
    },
  ]

  const providerHistory = sanitizeHistoryForProvider(history, 'stream', 1)
  const assistantMessage = providerHistory[1] as {
    content: Array<{ toolName?: string }>
  }

  assert.equal(assistantMessage.content[0]?.toolName, 'read_file')
  assert.deepEqual(validateModelHistoryForProvider(providerHistory), {
    valid: true,
    issues: [],
  })
})

test('sanitizeHistoryForProvider repairs blank tool ids by adjacent position', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '更新 todo',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: '',
          toolName: 'todo_write',
          input: { todos: [{ content: 'A', status: 'in_progress' }] },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: '',
          toolName: 'todo_write',
          output: { type: 'text', value: 'Todos updated' },
        },
      ],
    },
  ]

  const providerHistory = sanitizeHistoryForProvider(history, 'stream', 1)
  const assistantMessage = providerHistory[1] as {
    content: Array<{ toolCallId?: string }>
  }
  const toolMessage = providerHistory[2] as {
    content: Array<{ toolCallId?: string; output?: { value?: string } }>
  }

  assert.match(assistantMessage.content[0]?.toolCallId ?? '', /^synthetic-history-tool-1-0$/)
  assert.equal(toolMessage.content[0]?.toolCallId, assistantMessage.content[0]?.toolCallId)
  assert.equal(toolMessage.content[0]?.output?.value, 'Todos updated')
  assert.deepEqual(validateModelHistoryForProvider(providerHistory), {
    valid: true,
    issues: [],
  })
})

test('sanitizeHistoryForProvider keeps blank tool ids invalid when positional tool names differ', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '更新 todo',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: '',
          toolName: 'todo_write',
          input: { todos: [{ content: 'A', status: 'in_progress' }] },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: '',
          toolName: 'run_command',
          output: { type: 'text', value: 'Todos updated' },
        },
      ],
    },
  ]

  assert.throws(
    () => sanitizeHistoryForProvider(history, 'stream', 1),
    (error: any) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('tool-call 缺少 toolCallId') &&
      error.message.includes('tool-result 缺少 toolCallId')
  )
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

test('validateModelHistoryForProvider allows provider-local tool ids to repeat across turns', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: 'echo twice',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool_0',
          toolName: 'echo',
          input: { text: 'first' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool_0',
          toolName: 'echo',
          output: { type: 'text', value: '{"text":"first"}' },
        },
      ],
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool_0',
          toolName: 'echo',
          input: { text: 'second' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool_0',
          toolName: 'echo',
          output: { type: 'text', value: '{"text":"second"}' },
        },
      ],
    },
    {
      role: 'assistant',
      content: 'done',
    },
  ]

  assert.deepEqual(validateModelHistoryForProvider(history), {
    valid: true,
    issues: [],
  })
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
    (error: any) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('模型上下文本地校验失败') &&
      error.message.includes('缺少紧随其后的 tool-result'),
  )
})

test('assertValidModelHistoryForProvider rejects assistant or system prefill before send', () => {
  assert.throws(
    () =>
      assertValidModelHistoryForProvider(
        [
          { role: 'user', content: '开始' },
          { role: 'assistant', content: '完成。' },
        ],
        { phase: 'stream', turn: 3 }
      ),
    (error: any) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('assistant/system 消息收尾') &&
      error.message.includes('assistant prefill')
  )

  assert.throws(
    () =>
      assertValidModelHistoryForProvider(
        [
          { role: 'user', content: '开始' },
          { role: 'system', content: '请继续检查。' },
        ],
        { phase: 'stream', turn: 3 }
      ),
    (error: any) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('assistant/system 消息收尾')
  )
})

test('sanitizeHistoryForProvider downgrades internal system follow-up for provider compatibility', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: '开始' },
    createInternalFollowUpMessage('请检查刚才的改动。'),
  ]

  const providerHistory = sanitizeHistoryForProvider(history, 'stream', 3)

  assert.equal(history.at(-1)?.role, 'system')
  assert.equal(providerHistory.at(-1)?.role, 'user')
  assert.match(String(providerHistory.at(-1)?.content), /<sys_note/)
  assert.match(String(providerHistory.at(-1)?.content), /role="system"/)
  assert.match(String(providerHistory.at(-1)?.content), /请检查刚才的改动/)
})

test('sanitizeHistoryForProvider downgrades ContextOS generated assistant blocks before provider send', () => {
  const generatedSummary = buildContextOSGeneratedAssistantMessage({
    summaryText: '[自动压缩的早期上下文]\n历史摘要。',
    evidenceText: null,
    handlesText: null,
  })
  assert.ok(generatedSummary)
  const history: ModelMessage[] = [generatedSummary]

  const providerHistory = sanitizeHistoryForProvider(history, 'stream', 3)

  assert.equal(history.at(-1)?.role, 'assistant')
  assert.equal(providerHistory.at(-1)?.role, 'user')
  assert.match(String(providerHistory.at(-1)?.content), /自动压缩的早期上下文/)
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

test('stripOrphanToolResultParts removes a stray orphan result part co-located with a valid result', () => {
  // 复现 reverify1 的实际形态：流中止后，同一条 tool 消息里既有合法结果(call_valid)
  // 又混入了一个孤儿结果(call_orphan，对应 assistant tool-call 已丢)。只单靠 sanitizeHistory
  // 无法剥掉这个片段；strip 后历史应通过校验。
  const history: ModelMessage[] = [
    { role: 'user', content: 'go' },
    {
      role: 'assistant',
      content: [
        { type: 'tool-call', toolCallId: 'call_valid', toolName: 'ws_read', input: { path: 'a.js' } },
      ],
    },
    {
      role: 'tool',
      content: [
        { type: 'tool-result', toolCallId: 'call_valid', toolName: 'ws_read', output: { type: 'text', value: '{"ok":true}' } },
        { type: 'tool-result', toolCallId: 'call_orphan', toolName: 'ws_edit', output: { type: 'text', value: '{"ok":true}' } },
      ],
    },
    { role: 'user', content: 'continue' },
  ]

  const stripped = stripOrphanToolResultParts(history)
  assert.equal(stripped.changedMessages, 1)

  const toolMessage = stripped.history.find((message) => message.role === 'tool')
  assert.ok(toolMessage && Array.isArray(toolMessage.content))
  assert.equal((toolMessage!.content as unknown[]).length, 1)

  // 剥离后应满足 provider 校验（合法配对保留、孤儿片段已清）。
  assert.equal(validateModelHistoryForProvider(stripped.history).valid, true)
})

test('stripOrphanToolResultParts drops a tool message that is entirely orphan', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'go' },
    {
      role: 'tool',
      content: [
        { type: 'tool-result', toolCallId: 'call_orphan', toolName: 'ws_edit', output: { type: 'text', value: '{"ok":true}' } },
      ],
    },
    { role: 'user', content: 'continue' },
  ]

  const stripped = stripOrphanToolResultParts(history)
  assert.equal(stripped.changedMessages, 1)
  assert.equal(stripped.history.some((message) => message.role === 'tool'), false)
  assert.equal(validateModelHistoryForProvider(stripped.history).valid, true)
})
