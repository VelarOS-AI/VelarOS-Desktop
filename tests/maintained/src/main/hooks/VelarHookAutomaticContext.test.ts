import assert from 'node:assert/strict'
import { test } from 'node:test'

import { VelarHookCommandGateway } from '@main/hooks/VelarHookCommandGateway'

void test('unsupported context commands cannot enter the execution adapters', async () => {
  const events: unknown[] = []
  let adapterReads = 0
  const gateway = new VelarHookCommandGateway(
    { recordEvent: (event: unknown) => events.push(event) } as never,
    new Proxy(
      {},
      {
        get: () => {
          adapterReads += 1
          throw new Error('unexpected adapter access')
        },
      }
    ) as never
  )
  const result = await gateway.execute(
    { kind: 'compact_session', sessionId: 'active-task' } as never,
    { assertCurrent: () => {} }
  )

  assert.equal(result.ok, false)
  assert.equal(result.status, 'rejected')
  assert.equal(result.error?.code, 'INVALID_COMMAND')
  assert.equal(adapterReads, 0)
  assert.equal(events.length, 2)
})
