/**
 * @test-meta
 * title: Model tool allocator advisor
 * summary: 主进程 · 智能体：验证模型驱动工具分配器使用轻量工具目录，不接收参数 schema。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ToolAllocatorAdvisorInput } from '@velaros/agent-runtime'
import { ModelToolAllocatorAdvisor } from '@velaros/agent-runtime'

function inputForTurn(turn: number): ToolAllocatorAdvisorInput {
  return {
    turn,
    latestUserText: turn === 1 ? '查一下最新资料' : '继续',
    requests: [],
    enabledToolCategoryIds: ['general'],
    allowedToolCategoryIds: ['general', 'web'],
    hasWorkspaceRoot: true,
    catalog: {
      categories: [
        {
          id: 'general',
          toolNames: ['tool_request', 'tool_read', 'tool_reflect'],
        },
        {
          id: 'web',
          toolNames: ['web_search'],
        },
      ],
      tools: [
        {
          name: 'tool_request',
          categoryId: 'general',
          usage: 'request tools',
        },
        {
          name: 'tool_read',
          categoryId: 'general',
          usage: 'internal schema reader',
        },
        {
          name: 'tool_reflect',
          categoryId: 'general',
          usage: 'internal reflection proxy',
        },
        {
          name: 'web_search',
          categoryId: 'web',
          usage: 'Search the web',
          inputSchema: {
            type: 'object',
            properties: { query: { type: 'string' } },
          },
        } as any,
      ],
    },
  }
}

test('model advisor sends lightweight catalog without parameter schemas', async () => {
  const calls: Array<{
    system?: string
    messages?: Array<{ role: string; content: unknown }>
    abortSignal?: AbortSignal
  }> = []
  const abortController = new AbortController()
  const advisor = new ModelToolAllocatorAdvisor({
    generateText: async (request) => {
      calls.push(request as (typeof calls)[number])
      return {
        text:
          calls.length === 1
            ? JSON.stringify({
                grantedCategoryIds: ['web'],
                grantedToolNames: ['web_search'],
                message: 'advisor granted web',
              })
            : JSON.stringify({
                grantedCategoryIds: [],
                grantedToolNames: [],
                message: 'no extra tools',
              }),
      }
    },
  })

  advisor.configure({
    model: {} as never,
    abortSignal: abortController.signal,
  })

  const first = await advisor.advise(inputForTurn(1))
  const second = await advisor.advise(inputForTurn(2))

  assert.deepEqual(first, {
    grantedCategoryIds: ['web'],
    grantedToolNames: ['web_search'],
    message: 'advisor granted web',
  })
  assert.deepEqual(second, {
    grantedCategoryIds: [],
    grantedToolNames: [],
    message: 'no extra tools',
  })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].abortSignal, abortController.signal)
  assert.match(calls[0].system ?? '', /工具分配器/)
  assert.ok(String(calls[0].messages?.at(-1)?.content).includes('"web_search"'))
  assert.ok(String(calls[0].messages?.at(-1)?.content).includes('"usage"'))
  assert.doesNotMatch(String(calls[0].messages?.at(-1)?.content), /tool_read/)
  assert.doesNotMatch(String(calls[0].messages?.at(-1)?.content), /tool_reflect/)
  assert.doesNotMatch(String(calls[0].messages?.at(-1)?.content), /inputSchema/)
  assert.doesNotMatch(String(calls[0].messages?.at(-1)?.content), /properties/)
  assert.doesNotMatch(String(calls[0].messages?.at(-1)?.content), /不要压缩或忽略目录内容/)
  assert.ok(
    calls[1].messages?.some(
      (message) =>
        message.role === 'assistant' && String(message.content).includes('advisor granted web')
    )
  )
})

test('model advisor bounds retained allocator conversation history', async () => {
  const calls: Array<{ messages?: Array<{ role: string; content: unknown }> }> = []
  const advisor = new ModelToolAllocatorAdvisor({
    maxHistoryTurns: 2,
    generateText: async (request) => {
      calls.push(request as (typeof calls)[number])
      return {
        text: JSON.stringify({
          grantedCategoryIds: [],
          grantedToolNames: [],
          message: `turn ${calls.length}`,
        }),
      }
    },
  })

  advisor.configure({
    model: {} as never,
  })

  for (let turn = 1; turn <= 5; turn += 1) {
    await advisor.advise(inputForTurn(turn))
  }

  const lastMessages = calls.at(-1)?.messages ?? []
  const serialized = JSON.stringify(lastMessages)
  const currentPrompt = String(lastMessages.at(-1)?.content)

  assert.ok(lastMessages.length <= 5)
  assert.doesNotMatch(serialized, /turn=1/)
  assert.match(serialized, /turn=4/)
  assert.match(currentPrompt, /"turn":5/)
})
