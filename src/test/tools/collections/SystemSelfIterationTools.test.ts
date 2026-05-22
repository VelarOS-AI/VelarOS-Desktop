import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { systemTools } from '@velaros/system-tools'

test('system tool catalog does not expose legacy self-iteration process tools', () => {
  assert.equal('inspect_self_iteration_target' in systemTools, false)
  assert.equal('chat_with_self_iteration_target' in systemTools, false)
})
