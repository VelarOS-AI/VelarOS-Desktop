/**
 * @test-meta
 * title: 工具函数模块
 * summary: 共享 · 工具函数：验证本模块的核心行为与回归场景。
 * area: shared
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { optionalWhen } from '@velaros/core/utils/optionalWhen'

test('optionalWhen keeps undefined as the default absence value', () => {
  assert.equal(optionalWhen(isString, 'tool'), 'tool')
  assert.equal(optionalWhen(isString, 42), undefined)
  assert.equal(optionalWhen(false, 'tool'), undefined)
})

test('optionalWhen returns an explicit fallback when the guard or condition fails', () => {
  assert.equal(optionalWhen(isString, 'tool', ''), 'tool')
  assert.equal(optionalWhen(isString, 42, ''), '')
  assert.equal(optionalWhen(false, 'tool', 'fallback'), 'fallback')
})
