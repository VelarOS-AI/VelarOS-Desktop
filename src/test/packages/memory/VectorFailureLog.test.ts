/**
 * @test-meta
 * title: 向量失败日志节流
 * summary: 包 · 记忆：验证重复 embedding/向量失败不会在长工具验证中刷屏。
 * area: packages
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  logVectorFailureOnce,
  VectorFailureLogWindowMs,
} from '../../../../packages/memory/src/VectorFailureLog'

test('logVectorFailureOnce suppresses repeated vector failures for long verification runs', () => {
  const warnings: unknown[] = []
  const log = {
    warn: (message: string, payload?: unknown) => warnings.push({ message, payload }),
  }
  const scope = `vector-test-${Date.now()}-${Math.random()}`
  const error = new Error('401 Unauthorized: invalid_issuer')

  logVectorFailureOnce(log, scope, 'knowledge indexed without complete vector sync', error)
  logVectorFailureOnce(log, scope, 'knowledge indexed without complete vector sync', error)

  assert.equal(VectorFailureLogWindowMs, 10 * 60_000)
  assert.equal(warnings.length, 1)
})
