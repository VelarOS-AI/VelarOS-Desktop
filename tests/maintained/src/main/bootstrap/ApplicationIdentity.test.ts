import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveAppDisplayName,
  resolveApplicationIconVariant,
} from '../../../../../src/main/bootstrap/ApplicationIdentity'

void describe('application identity', () => {
  void test('isolates development Safe Storage from the packaged application', () => {
    assert.equal(resolveAppDisplayName(true), 'VelarOS Desktop')
    assert.equal(resolveAppDisplayName(false), 'VelarOS Desktop Dev')
  })

  void test('uses a visibly marked icon only for the unpackaged development application', () => {
    assert.equal(resolveApplicationIconVariant(true), 'production')
    assert.equal(resolveApplicationIconVariant(false), 'development')
  })
})
