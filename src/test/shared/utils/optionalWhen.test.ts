import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { optionalWhen } from '@velaros/core/utils/optionalWhen'

import '../../../shared/extensions'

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
