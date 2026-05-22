import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { systemSelfIterationTools } from '@velaros/system-tools'

import type { ToolContext } from '../../../main/tools/ToolTypes'

test('self-iteration target tools are available only inside the workbench context', () => {
  assert.equal(
    systemSelfIterationTools.inspect_self_iteration_target.isAvailable?.({
      developerContext: null,
    } as ToolContext),
    false
  )
  assert.equal(
    systemSelfIterationTools.inspect_self_iteration_target.isAvailable?.({
      developerContext: 'self-iteration-workbench',
    } as ToolContext),
    true
  )
})

test('self-iteration target tool catalog no longer exposes target chat sending', () => {
  assert.equal('chat_with_self_iteration_target' in systemSelfIterationTools, false)
})
