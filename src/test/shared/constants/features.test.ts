import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveDevOnlyGatewayProviderEnabled } from '../../../shared/constants/features'

test('dev-only gateway provider is hidden in production without a build define', () => {
  assert.equal(resolveDevOnlyGatewayProviderEnabled(undefined, 'production'), false)
})

test('dev-only gateway provider is visible outside production without a build define', () => {
  assert.equal(resolveDevOnlyGatewayProviderEnabled(undefined, 'development'), true)
  assert.equal(resolveDevOnlyGatewayProviderEnabled(undefined, undefined), true)
})

test('dev-only gateway provider follows the build define when present', () => {
  assert.equal(resolveDevOnlyGatewayProviderEnabled(true, 'production'), true)
  assert.equal(resolveDevOnlyGatewayProviderEnabled(false, 'development'), false)
})
