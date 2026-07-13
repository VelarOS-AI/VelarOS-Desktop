import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ModelMessage } from 'ai'

import {
  type KernelSessionInputSnapshot,
  PersistentKernelSessionInputStore,
} from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'

import { CloudSessionAccess } from '../account/CloudSessionAccess'

const runtimeGlobals = globalThis as unknown as {
  Log?: { tag: () => Record<'debug' | 'error' | 'info' | 'warn', () => void> }
}
runtimeGlobals.Log ??= {
  tag: () => ({
    debug: () => undefined,
    error: () => undefined,
    info: () => undefined,
    warn: () => undefined,
  }),
}

async function runGuidanceRevocationRace(
  blockedSave: 1 | 2,
  withOlderAdmittedInput = false
): Promise<{
  deliveryCount: number
  latestSnapshot: KernelSessionInputSnapshot
  pendingCount: number
  saveCount: number
}> {
  const { ChatKernelSessionBridge } = await import('./KernelSessionBridge')
  const sessionAccess = new CloudSessionAccess()
  sessionAccess.setAuthenticated(true)
  const authorization = sessionAccess.createLease()

  let releaseBlockedSave: (() => void) | undefined
  let markBlockedSaveStarted: (() => void) | undefined
  const blockedSaveStarted = new Promise<void>((resolve) => {
    markBlockedSaveStarted = resolve
  })
  const waitForBlockedSaveRelease = new Promise<void>((resolve) => {
    releaseBlockedSave = resolve
  })
  let saveCount = 0
  const initialSnapshot: KernelSessionInputSnapshot = {
    inputs: withOlderAdmittedInput
      ? [
          {
            id: 'older-guidance',
            sessionId: 'session-guidance-race',
            seq: 1,
            role: 'user',
            content: 'older pending guidance',
            delivery: 'steer',
            status: 'admitted',
            createdAt: 1,
          },
        ]
      : [],
  }
  let latestSnapshot: KernelSessionInputSnapshot = initialSnapshot
  const inputStore = new PersistentKernelSessionInputStore({
    loadSnapshot: () => initialSnapshot,
    saveSnapshot: async (snapshot) => {
      saveCount += 1
      latestSnapshot = snapshot
      if (saveCount === blockedSave) {
        markBlockedSaveStarted?.()
        await waitForBlockedSaveRelease
      }
    },
  })
  let deliveryCount = 0
  const bridge = new ChatKernelSessionBridge({
    executionService: {
      provideGuidanceForSourceSession: async () => {
        deliveryCount += 1
      },
    },
    executionCoordinator: {
      run: async () => undefined,
    },
    inputStore,
  } as unknown as ConstructorParameters<typeof ChatKernelSessionBridge>[0])

  const execution = bridge.provideGuidance(
    {
      sessionId: 'session-guidance-race',
      message: {
        messageId: 'guidance-race-1',
        role: 'user',
        textBlocks: ['must not survive logout'],
        toolCalls: [],
      },
    },
    { role: 'user', content: 'must not survive logout' } satisfies ModelMessage,
    authorization
  )
  await blockedSaveStarted

  sessionAccess.setAuthenticated(false)
  sessionAccess.setAuthenticated(true)
  releaseBlockedSave?.()

  await assert.rejects(
    execution,
    (error: unknown) => error instanceof AppError && error.code === 'AUTH'
  )

  return {
    deliveryCount,
    latestSnapshot,
    pendingCount: await inputStore.countPending('session-guidance-race'),
    saveCount,
  }
}

void describe('Hook guidance authorization', () => {
  void test('cancels persisted guidance when its login lease expires during admission', async () => {
    const result = await runGuidanceRevocationRace(1)

    assert.equal(result.deliveryCount, 0)
    assert.equal(result.saveCount, 2)
    assert.equal(result.latestSnapshot.inputs.length, 1)
    assert.equal(result.latestSnapshot.inputs[0]?.status, 'cancelled')
    assert.equal(result.pendingCount, 0)
  })

  void test('cancels only its own promoted guidance when the lease expires during promotion', async () => {
    const result = await runGuidanceRevocationRace(2, true)

    assert.equal(result.deliveryCount, 0)
    assert.equal(result.saveCount, 3)
    assert.deepEqual(
      result.latestSnapshot.inputs.map((input) => ({ id: input.id, status: input.status })),
      [
        { id: 'older-guidance', status: 'admitted' },
        { id: 'guidance-race-1', status: 'cancelled' },
      ]
    )
    assert.equal(result.pendingCount, 1)
  })
})
