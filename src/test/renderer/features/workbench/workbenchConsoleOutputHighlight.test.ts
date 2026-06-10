/**
 * @test-meta
 * title: 控制台输出高亮
 * summary: 渲染层 · 功能：验证 workbench 控制台 ANSI 与语义着色。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { highlightWorkbenchConsoleOutput } from '../../../../renderer/src/features/workbench/models/commands/workbenchConsoleOutputHighlight'

function tokenTexts(text: string): string {
  return highlightWorkbenchConsoleOutput(text)
    .map((token) => `${token.kind}:${JSON.stringify(token.text)}`)
    .join('|')
}

test('workbench console highlight colors structured log prefixes', () => {
  const tokens = highlightWorkbenchConsoleOutput(
    '2024-06-10T12:00:00.000Z [DBG] bootstrap ready {"port": 3000, "ok": true}'
  )

  assert.equal(tokens.some((token) => token.kind === 'timestamp'), true)
  assert.equal(tokens.some((token) => token.kind === 'levelDbg'), true)
  assert.equal(tokens.some((token) => token.kind === 'jsonKey' && token.text.includes('port')), true)
  assert.equal(tokens.some((token) => token.kind === 'number' && token.text === '3000'), true)
  assert.equal(tokens.some((token) => token.kind === 'boolean' && token.text === 'true'), true)
})

test('workbench console highlight colors stack traces', () => {
  const tokens = highlightWorkbenchConsoleOutput(
    '    at bootstrap (/Users/mac/app/src/main.ts:12:8)'
  )

  assert.equal(tokens.some((token) => token.kind === 'stackFunction' && token.text === 'bootstrap'), true)
  assert.equal(
    tokens.some((token) => token.kind === 'stackPath' && token.text.includes('main.ts')),
    true
  )
})

test('workbench console highlight preserves ansi colors', () => {
  assert.equal(tokenTexts('\x1b[32mok\x1b[0m fail'), 'ansiGreen:"ok"|plain:" fail"')
})
