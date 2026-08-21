import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isMutationFromToolContract } from '../../../../src/devtools/agent-lab/RealTaskCapture'

describe('real task tool effect classification', () => {
  test('trusts formal tool effects over broad category heuristics', () => {
    assert.equal(
      isMutationFromToolContract('read', 'computer:screen_size', 'computer-control'),
      false
    )
    assert.equal(
      isMutationFromToolContract('execute', 'computer:click', 'computer-control'),
      true
    )
    assert.equal(isMutationFromToolContract('write', 'project:edit', 'project-changes'), true)
  })

  test('uses conservative inference only when an external tool has no effect contract', () => {
    assert.equal(isMutationFromToolContract(null, 'computer:screen_size', 'computer-control'), true)
    assert.equal(isMutationFromToolContract(null, 'system:read', 'general'), false)
  })
})
