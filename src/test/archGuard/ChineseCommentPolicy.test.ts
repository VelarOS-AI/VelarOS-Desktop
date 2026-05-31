/**
 * @test-meta
 * title: 中文注释策略
 * summary: 架构护栏：中文注释使用范围与格式策略。
 * area: arch-guard
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { velarosCodeStyleChecks } from '../../../packages/arch-guard-velaros/src/checks/code-style'

test('code-style keeps English prose comments forbidden without requiring doc comments', () => {
  const ids = new Set(velarosCodeStyleChecks.map((check) => check.id))

  assert.equal(ids.has('velaros/code-style/require-chinese-comments'), true)
  assert.equal(ids.has('velaros/code-style/require-class-comment'), false)
  assert.equal(ids.has('velaros/code-style/require-public-method-comment'), false)
})
