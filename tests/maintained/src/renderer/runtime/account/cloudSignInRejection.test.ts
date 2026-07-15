import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveCloudSignInRejectionPresentation } from '../../../../../../src/renderer/src/runtime/account/cloudSignInRejection.pure'

void describe('resolveCloudSignInRejectionPresentation', () => {
  void test('keeps an offline-seat rejection visible until manual dismissal', () => {
    assert.deepEqual(resolveCloudSignInRejectionPresentation('DESKTOP_OFFLINE_SEAT_OCCUPIED'), {
      duration: Number.POSITIVE_INFINITY,
      showClose: true,
    })
    assert.equal(resolveCloudSignInRejectionPresentation('AUTH'), null)
  })
})
