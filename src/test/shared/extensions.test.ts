import assert from 'node:assert/strict'

import { test } from 'bun:test'

import '../../shared/extensions'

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
