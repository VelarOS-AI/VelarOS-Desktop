/**
 * @test-meta
 * title: Kernel Policy
 * summary: 主进程 · 智能体：验证 session 输入和 pending interaction 的内核策略。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { KernelSessionPolicy } from '@velaros/agent-runtime'

test('KernelSessionPolicy classifies user sends as queue and guidance as steer', () => {
  const policy = new KernelSessionPolicy()

  assert.equal(policy.resolveDelivery({ kind: 'chat-send' }), 'queue')
  assert.equal(policy.resolveDelivery({ kind: 'guidance' }), 'steer')
})

test('KernelSessionPolicy resolves pending runtime status from interaction probes', () => {
  const policy = new KernelSessionPolicy()

  assert.deepEqual(
    policy.resolveRuntimeStatus({
      hasPendingConfirmation: true,
      hasPendingInput: false,
      running: true,
      cancelRequested: false,
      queuedInputs: 2,
      backgroundJobs: 1,
    }),
    {
      hasPendingConfirmation: true,
      hasPendingInput: false,
      running: true,
      pendingPrompt: true,
      cancelRequested: false,
      cancellable: true,
      queuedInputs: 2,
      backgroundJobs: 1,
    }
  )
})
