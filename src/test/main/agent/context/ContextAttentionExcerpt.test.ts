/**
 * @test-meta
 * title: 结构感知折叠预览
 * summary: 主进程 · Agent：折叠工具结果时保留全部顶层字段、只截断大嵌套值,取代盲砍前 N 字。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildStructuredExcerpt } from '@velaros/agent-runtime'

test('structured excerpt keeps all top-level fields even when a big field buries key data', () => {
  // 复刻事故:browser_performance 结果里 keyMetrics 在顶层、CLS 深埋在 3500 字 summary。
  const bigSummary = `URL: https://x\n${'boilerplate '.repeat(120)}\n  - CLS: 0.00\n${'tail '.repeat(200)}`
  const serialized = JSON.stringify({
    status: 'completed',
    url: 'https://www.wikipedia.org/',
    keyMetrics: 'NAVIGATION_0: LCP 499 ms, CLS 0.00',
    summary: bigSummary,
    insightSetIds: ['NAVIGATION_0'],
    durationMs: 5000,
  })

  const { excerpt, kind, truncated } = buildStructuredExcerpt(serialized)
  assert.equal(kind, 'json')
  assert.equal(truncated, true)

  // 盲砍前 360 字会漏掉 keyMetrics/insightSetIds;结构感知必须保留它们。
  assert.match(excerpt, /keyMetrics/)
  assert.match(excerpt, /CLS 0\.00/) // keyMetrics 全值可见
  assert.match(excerpt, /insightSetIds/)
  assert.match(excerpt, /NAVIGATION_0/)
  assert.match(excerpt, /durationMs/)
  // 大 summary 被截断但留标记
  assert.match(excerpt, /截断/)
  // 预览应远小于原文
  assert.ok(excerpt.length < serialized.length / 2)
})

test('structured excerpt preserves fully small results without truncation flag', () => {
  const serialized = JSON.stringify({ ok: true, count: 3, items: ['a', 'b', 'c'] })
  const { excerpt, kind, truncated } = buildStructuredExcerpt(serialized)
  assert.equal(kind, 'json')
  assert.equal(truncated, false)
  assert.match(excerpt, /"ok":true/)
  assert.match(excerpt, /"count":3/)
  assert.match(excerpt, /"a","b","c"/)
})

test('structured excerpt summarizes large arrays and deep objects', () => {
  const serialized = JSON.stringify({
    rows: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `row-${i}` })),
    meta: { total: 200 },
  })
  const { excerpt, truncated } = buildStructuredExcerpt(serialized)
  assert.equal(truncated, true)
  assert.match(excerpt, /rows/)
  assert.match(excerpt, /200/) // 数组长度可见
  assert.match(excerpt, /meta/)
  assert.match(excerpt, /total/) // 小对象递归保留
})

test('structured excerpt falls back to head truncation for non-JSON text', () => {
  const text = `plain log line\n${'x'.repeat(2000)}`
  const { excerpt, kind, truncated } = buildStructuredExcerpt(text)
  assert.equal(kind, 'text')
  assert.equal(truncated, true)
  assert.match(excerpt, /^plain log line/)
  assert.match(excerpt, /截断/)
  assert.ok(excerpt.length < text.length)
})

test('structured excerpt caps total size and marks omitted fields', () => {
  const many: Record<string, string> = {}
  for (let i = 0; i < 80; i += 1) many[`field_${i}`] = `value-${i}-${'p'.repeat(60)}`
  const { excerpt, truncated } = buildStructuredExcerpt(JSON.stringify(many))
  assert.equal(truncated, true)
  assert.match(excerpt, /__omittedFields|个字段/)
  assert.ok(excerpt.length < 2_000, `预览应受总预算约束,实际 ${excerpt.length}`)
})
