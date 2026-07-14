import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { dispatchAgentSchema } from './DispatchAgent'

const BaseDispatchInput = {
  agent_name: 'Scout',
  prompt: 'Inspect the target project and report the relevant files.',
}

void describe('dispatch_agent target policy', () => {
  void test('accepts current-project and cross-project dispatch', () => {
    assert.equal(dispatchAgentSchema.parse(BaseDispatchInput).target, undefined)
    assert.equal(
      dispatchAgentSchema.parse({
        ...BaseDispatchInput,
        target: { kind: 'project', workspace_id: 'project-2' },
      }).target?.workspace_id,
      'project-2'
    )
  })

  void test('rejects system and browser targets at the schema boundary', () => {
    for (const kind of ['system', 'browser']) {
      assert.throws(() =>
        dispatchAgentSchema.parse({
          ...BaseDispatchInput,
          target: { kind },
        })
      )
    }
  })
})
