/**
 * @test-meta
 * title: Kernel Controller
 * summary: 主进程 · 智能体：验证 transport-agnostic session controller facade。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { KernelSessionController } from '@velaros/agent-runtime'

test('KernelSessionController admits input and wakes the target session on send', async () => {
  const calls: string[] = []
  const controller = new KernelSessionController({
    admit: async (input) => {
      calls.push(`admit:${input.id}`)
      return { inputId: input.id, sessionId: input.sessionId, seq: 1 }
    },
    wake: async (target) => {
      calls.push(`wake:${target.sessionId}:${target.seq}`)
    },
    steer: async () => undefined,
    answer: async () => undefined,
    approve: async () => undefined,
    runtimeStatus: async () => ({
      hasPendingConfirmation: false,
      hasPendingInput: false,
      running: false,
      pendingPrompt: false,
      cancelRequested: false,
      cancellable: false,
      queuedInputs: 0,
      backgroundJobs: 0,
    }),
    cancel: async () => undefined,
  })

  const receipt = await controller.send({
    id: 'input-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'hello',
  })

  assert.deepEqual(calls, ['admit:input-1', 'wake:session-1:1'])
  assert.deepEqual(receipt, { inputId: 'input-1', sessionId: 'session-1', seq: 1 })
})

test('KernelSessionController routes steering and pending interactions through the adapter', async () => {
  const calls: string[] = []
  const controller = new KernelSessionController({
    admit: async (input) => {
      calls.push(`admit:${input.delivery}:${input.id}`)
      return { inputId: input.id, sessionId: input.sessionId, seq: 1 }
    },
    wake: async () => undefined,
    steer: async (input) => {
      calls.push(`steer:${input.sessionId}:${input.content}`)
    },
    answer: async (input) => {
      calls.push(`answer:${input.sessionId}:${input.answer}`)
    },
    approve: async (input) => {
      calls.push(`approve:${input.sessionId}:${input.approved}`)
    },
    runtimeStatus: async (target) => {
      calls.push(`status:${target.sessionId}`)
      return {
        hasPendingConfirmation: true,
        hasPendingInput: false,
        running: true,
        pendingPrompt: true,
        cancelRequested: false,
        cancellable: true,
        queuedInputs: 1,
        backgroundJobs: 0,
      }
    },
    cancel: async () => undefined,
  })

  await controller.steer({
    id: 'steer-1',
    sessionId: 'session-1',
    role: 'user',
    content: 'continue with this constraint',
  })
  await controller.answer({ sessionId: 'session-1', answer: 'answer text' })
  await controller.approve({ sessionId: 'session-1', approved: true })
  const status = await controller.runtimeStatus({ sessionId: 'session-1' })

  assert.deepEqual(calls, [
    'admit:steer:steer-1',
    'steer:session-1:continue with this constraint',
    'answer:session-1:answer text',
    'approve:session-1:true',
    'status:session-1',
  ])
  assert.deepEqual(status, {
    hasPendingConfirmation: true,
    hasPendingInput: false,
    running: true,
    pendingPrompt: true,
    cancelRequested: false,
    cancellable: true,
    queuedInputs: 1,
    backgroundJobs: 0,
  })
})
