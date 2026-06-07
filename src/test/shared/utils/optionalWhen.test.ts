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

test('optionalWhen accepts TypeGuards predicate functions only for guard execution', () => {
  assert.deepEqual(optionalWhen(isNonEmptyArray, ['tool']), ['tool'])
  assert.equal(optionalWhen(isNonEmptyArray, []), undefined)
})

test('optionalWhen rejects zero-argument function conditions without calling them', () => {
  let called = false
  const condition = () => {
    called = true
    return true
  }
  const selected = () => 'selected'

  assert.throws(
    () => optionalWhen(condition as unknown, selected),
    /only accepts TypeGuards predicate functions/,
  )
  assert.equal(called, false)
})

test('optionalWhen rejects non-TypeGuards callback conditions without calling them', () => {
  let called = false
  const onSelect = (_value: unknown) => {
    called = true
    return false
  }
  const selected = 'selected'

  assert.throws(
    () => optionalWhen(onSelect as unknown, selected),
    /only accepts TypeGuards predicate functions/,
  )
  assert.equal(called, false)
})
