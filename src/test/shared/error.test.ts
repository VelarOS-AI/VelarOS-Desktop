/**
 * @test-meta
 * title: 错误
 * summary: 共享契约：验证错误的核心行为与回归场景。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { AppError } from '@velaros/core/error'

test('AppError extracts OpenAI stream error details from nested objects', () => {
  const error = AppError.from({
    type: 'error',
    sequence_number: 2,
    error: {
      type: 'insufficient_quota',
      code: 'insufficient_quota',
      message: 'You exceeded your current quota, please check your plan and billing details.',
      param: null,
    },
  })

  assert.equal(error.code, 'insufficient_quota')
  assert.equal(
    error.message,
    'You exceeded your current quota, please check your plan and billing details.'
  )
})

test('AppError avoids object placeholder messages for unknown objects', () => {
  const error = AppError.from({
    detail: {
      reason: 'missing message field',
    },
  })

  assert.notEqual(error.message, '[object Object]')
  assert.match(error.message, /missing message field/)
})

test('AppError redacts sensitive unknown object fields', () => {
  const error = AppError.from({
    requestBodyValues: {
      input: 'secret prompt',
    },
    apiKey: 'secret-key',
    detail: 'fallback object summary',
  })

  assert.match(error.message, /fallback object summary/)
  assert.doesNotMatch(error.message, /secret prompt/)
  assert.doesNotMatch(error.message, /secret-key/)
})
