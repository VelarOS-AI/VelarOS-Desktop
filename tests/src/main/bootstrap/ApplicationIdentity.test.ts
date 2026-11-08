import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveAppDisplayName } from '../../../../src/main/utils/application'

void describe('application identity', () => {
  void test('distinguishes development from the packaged application', () => {
    assert.equal(resolveAppDisplayName(true), 'VelarOS Desktop')
    assert.equal(resolveAppDisplayName(false), 'VelarOS Desktop Dev')
  })
})
