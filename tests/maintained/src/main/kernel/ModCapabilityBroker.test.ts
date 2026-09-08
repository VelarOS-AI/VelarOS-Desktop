import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { invokeModCapability } from '../../../../../src/main/kernel/ModCapabilityBroker'

function createPorts(ownerModId = 'velaros.owner') {
  const audits: unknown[] = []
  return {
    audits,
    ports: {
      acquireOriginLease: () => ({ signal: new AbortController().signal, isCurrent: () => true }),
      acquirePermissionLease: () => ({ isCurrent: () => true }),
      resolveCapability: () => ({
        getOperationMetadata: (operation: string) =>
          operation === 'read' ? { permissions: [] } : undefined,
        invoke: async () => ({ value: 'ok' }),
      }),
      requestPermission: async () => ({ status: 'granted' as const }),
      resolveOrigin: async () => ({
        active: true,
        trust: 'bundled-official',
        declaredPermissions: [],
      }),
      resolveContributedPublicOperation: (capabilityId: string, operation: string) =>
        capabilityId === 'velaros.owner.store' && operation === 'read' ? { ownerModId } : null,
      audit: (entry: unknown) => audits.push(entry),
    },
  }
}

void describe('Mod capability broker owner-bound renderer operations', () => {
  void test('allows the owning active Mod through the normal metadata and audit chain', async () => {
    const { audits, ports } = createPorts()
    const result = await invokeModCapability(
      {
        modId: 'velaros.owner',
        contributionId: 'mod-page:velaros.owner:home',
        capabilityId: 'velaros.owner.store',
        operation: 'read',
      },
      ports
    )

    assert.deepEqual(result, { status: 'ok', result: { value: 'ok' } })
    assert.equal(audits.length, 1)
  })

  void test('does not expose one Mod private renderer operation to another Mod', async () => {
    const { ports } = createPorts()
    const result = await invokeModCapability(
      {
        modId: 'velaros.other',
        contributionId: 'mod-page:velaros.other:home',
        capabilityId: 'velaros.owner.store',
        operation: 'read',
      },
      ports
    )

    assert.equal(result.status, 'unavailable')
  })
})

void test('revoking an earlier permission while another prompt is pending prevents invocation', async () => {
  let current = true
  let entered!: () => void
  let approve!: () => void
  const asking = new Promise<void>((resolve) => {
    entered = resolve
  })
  const approval = new Promise<void>((resolve) => {
    approve = resolve
  })
  let invoked = false
  const { ports } = createPorts()
  const result = invokeModCapability(
    {
      modId: 'velaros.owner',
      contributionId: 'button',
      capabilityId: 'velaros.owner.store',
      operation: 'read',
    },
    {
      ...ports,
      acquirePermissionLease: (_id, permission) => ({
        isCurrent: () => permission !== 'fs:read' || current,
      }),
      resolveOrigin: async () => ({
        active: true,
        trust: 'local-dev',
        declaredPermissions: ['fs:read', 'fs:write'],
      }),
      resolveCapability: () => ({
        getOperationMetadata: () => ({ permissions: ['fs:read', 'fs:write'] }),
        invoke: async () => {
          invoked = true
          return {}
        },
      }),
      requestPermission: async (_id, request) => {
        if (request.permission === 'fs:write') {
          entered()
          await approval
        }
        return { status: 'granted' }
      },
    }
  )
  await asking
  current = false
  approve()
  assert.equal((await result).status, 'denied')
  assert.equal(invoked, false)
})

void test('disabling the caller sends an abort signal and preserves a confirmed capability completion', async () => {
  const controller = new AbortController()
  let entered!: () => void
  const invoked = new Promise<void>((resolve) => {
    entered = resolve
  })
  const { ports } = createPorts()
  const result = invokeModCapability(
    {
      modId: 'velaros.owner',
      contributionId: 'button',
      capabilityId: 'velaros.owner.store',
      operation: 'read',
    },
    {
      ...ports,
      acquireOriginLease: () => ({
        signal: controller.signal,
        isCurrent: () => !controller.signal.aborted,
      }),
      resolveCapability: () => ({
        getOperationMetadata: () => ({ permissions: [] }),
        invoke: async (_operation, _scope, _input, signal) => {
          assert.ok(signal)
          entered()
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true })
          )
          return {}
        },
      }),
    }
  )
  await invoked
  controller.abort()
  assert.deepEqual(await result, { status: 'ok', result: {} })
})

void test('an invocation interrupted by caller disable reports an unconfirmed failure, not denied admission', async () => {
  const controller = new AbortController()
  let entered!: () => void
  const invoked = new Promise<void>((resolve) => {
    entered = resolve
  })
  const { ports } = createPorts()
  const result = invokeModCapability(
    {
      modId: 'velaros.owner',
      contributionId: 'button',
      capabilityId: 'velaros.owner.store',
      operation: 'read',
    },
    {
      ...ports,
      acquireOriginLease: () => ({
        signal: controller.signal,
        isCurrent: () => !controller.signal.aborted,
      }),
      resolveCapability: () => ({
        getOperationMetadata: () => ({ permissions: [] }),
        invoke: async (_operation, _scope, _input, signal) => {
          assert.ok(signal)
          entered()
          await new Promise<void>((_resolve, reject) =>
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          )
          return {}
        },
      }),
    }
  )
  await invoked
  controller.abort()
  const failed = await result
  assert.equal(failed.status, 'failed')
  if (failed.status !== 'failed') assert.fail('expected an execution failure')
  assert.match(failed.reason, /outcome was not confirmed/u)
})
