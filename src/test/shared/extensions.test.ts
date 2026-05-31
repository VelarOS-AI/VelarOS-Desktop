/**
 * @test-meta
 * title: 扩展
 * summary: 共享契约：验证扩展的核心行为与回归场景。
 * area: shared
 */
import '../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { AppError as CoreAppError } from '../../../packages/core/src/error'

test('semantic prototype extensions stay non-enumerable', () => {
  assert.equal(Object.prototype.propertyIsEnumerable.call(Array.prototype, 'unique'), false)
  assert.equal(Object.prototype.propertyIsEnumerable.call(Array.prototype, 'compact'), false)
  assert.equal(Object.prototype.propertyIsEnumerable.call(String.prototype, 'truncate'), false)
  assert.equal(Object.prototype.propertyIsEnumerable.call(Number.prototype, 'clamp'), false)

  const arrayKeys: string[] = []
  for (const key in [1, 2, 3]) {
    arrayKeys.push(key)
  }

  assert.deepEqual(arrayKeys, ['0', '1', '2'])
})

test('isPresent is available at runtime', () => {
  assert.equal(isPresent('value'), true)
  assert.equal(isPresent(null), false)
  assert.equal(isPresent(undefined), false)
})

test('AppError is available at runtime', () => {
  assert.equal(AppError, CoreAppError)
  assert.equal(AppError.getMessage(new Error('boom')), 'boom')
})

test('JSON.stringifyPretty formats two-space JSON by default', () => {
  assert.equal(Object.prototype.propertyIsEnumerable.call(JSON, 'stringifyPretty'), false)
  assert.equal(JSON.stringifyPretty({ ok: true }), JSON.stringify({ ok: true }, null, 2))
})

test('collection and positive count guards are available at runtime', () => {
  assert.equal(hasArrayItems(['changed.ts']), true)
  assert.equal(hasArrayItems([]), false)
  assert.equal(hasArrayItems(1), false)

  assert.equal(isPositiveNumber(2), true)
  assert.equal(isPositiveNumber(0), false)
  assert.equal(isPositiveNumber(-1), false)
  assert.equal(isPositiveNumber('2'), false)
})

test('record guard is available at runtime as the plain object alias', () => {
  assert.equal(isRecord({ path: 'changed.ts' }), true)
  assert.equal(isRecord([]), false)
  assert.equal(isRecord(null), false)
  assert.equal(isRecord, isPlainObject)
})

test('literal boolean guards are available at runtime', () => {
  assert.equal(isTrue(true), true)
  assert.equal(isTrue(false), false)
  assert.equal(isTrue(null), false)

  assert.equal(isFalse(false), true)
  assert.equal(isFalse(true), false)
  assert.equal(isFalse(undefined), false)
})
