/**
 * @test-meta
 * title: 断言
 * summary: 共享契约：验证断言的核心行为与回归场景。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { assertInvariant, assertPresent, required } from '@velaros/core/assert'
import { AppError } from '@velaros/core/error'

test('assertPresent throws assertion AppError for nullish values', () => {
  assert.throws(
    () => assertPresent(null, 'session must exist', { sessionId: 'missing' }),
    (error: any) => {
      assert.ok(error instanceof AppError)
      assert.equal(error.code, 'ASSERTION')
      assert.equal(error.message, 'session must exist')
      assert.deepEqual(error.context, { sessionId: 'missing' })
      return true
    }
  )
})

test('assertPresent narrows present values', () => {
  const value: string | undefined = 'ready'

  assertPresent(value, 'value must exist')

  const uppercased: string = value.toUpperCase()
  assert.equal(uppercased, 'READY')
})

test('required returns the present value', () => {
  const value: number | null = 42

  const resolved: number = required(value, 'value must exist')

  assert.equal(resolved, 42)
})

test('assertInvariant throws invariant AppError when condition is false', () => {
  assert.throws(
    () => assertInvariant(false, 'tool result must be finalized', { toolName: 'demo' }),
    (error: any) => {
      assert.ok(error instanceof AppError)
      assert.equal(error.code, 'INVARIANT')
      assert.equal(error.message, 'tool result must be finalized')
      assert.deepEqual(error.context, { toolName: 'demo' })
      return true
    }
  )
})
