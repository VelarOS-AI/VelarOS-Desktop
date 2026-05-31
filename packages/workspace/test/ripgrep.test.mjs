/**
 * @test-meta
 * title: 工作区文本搜索
 * summary: 发布契约：验证高速文本搜索提供者集成与结果格式。
 * area: packages
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseRipgrepJsonLines } from '../dist/search/ripgrep.js'

test('parseRipgrepJsonLines extracts path, line, columns from rg --json match line', () => {
  const line = JSON.stringify({
    type: 'match',
    data: {
      path: { text: 'src/a.ts' },
      lines: { text: 'hello world\n' },
      line_number: 3,
      submatches: [{ start: 0, end: 5 }],
    },
  })
  const hits = parseRipgrepJsonLines(`${line}\n`, 10)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].path, 'src/a.ts')
  assert.equal(hits[0].range?.startLine, 3)
  assert.equal(hits[0].range?.startColumn, 1)
  assert.equal(hits[0].range?.endColumn, 6)
  assert.match(hits[0].snippet ?? '', /hello world/)
})

test('parseRipgrepJsonLines ignores bad JSON lines and respects maxResults', () => {
  const good = JSON.stringify({
    type: 'match',
    data: {
      path: { text: 'b.ts' },
      lines: { text: 'x\n' },
      line_number: 1,
      submatches: [],
    },
  })
  const stdout = ['not-json', good, good].join('\n')
  const hits = parseRipgrepJsonLines(stdout, 1)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].path, 'b.ts')
})
