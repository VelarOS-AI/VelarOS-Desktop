import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveUnattendedConfirmationRejection } from './UnattendedToolPolicy'

void describe('unattended tool confirmation policy', () => {
  void test('denies high-risk and manual confirmations without waiting for UI', () => {
    assert.ok(resolveUnattendedConfirmationRejection(true, { approvalRisk: 'high' }))
    assert.ok(
      resolveUnattendedConfirmationRejection(true, {
        approvalRisk: 'low',
        requireManualApproval: true,
      })
    )
  })

  void test('allows explicit low-risk confirmations and leaves interactive runs unchanged', () => {
    assert.equal(resolveUnattendedConfirmationRejection(true, { approvalRisk: 'low' }), null)
    assert.equal(resolveUnattendedConfirmationRejection(false, { approvalRisk: 'high' }), null)
  })
})
