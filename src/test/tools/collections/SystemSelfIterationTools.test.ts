import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { systemTools } from '@velaros/system-tools'

test('system tool catalog does not expose legacy self-iteration process tools', () => {
  assert.equal(
    (systemTools as any).inspect_self_iteration_target,
    undefined
  )
  assert.equal(
    (systemTools as any).chat_with_self_iteration_target,
    undefined
  )
})
