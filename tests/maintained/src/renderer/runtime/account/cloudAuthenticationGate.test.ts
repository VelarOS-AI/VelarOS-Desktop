import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  isCloudAccountAuthenticated,
  resolveCloudAuthenticationGateMode,
} from '../../../../../../apps/desktop/src/renderer/src/runtime/account/cloudAuthenticationGate.pure'

void describe('resolveCloudAuthenticationGateMode', () => {
  void test('only an authenticated account snapshot can enter the application', () => {
    assert.equal(resolveCloudAuthenticationGateMode('ready'), 'content')
    assert.equal(resolveCloudAuthenticationGateMode('loading'), 'loading')
    assert.equal(resolveCloudAuthenticationGateMode('signed-out'), 'sign-in')
    // 钥匙串/Safe Storage 拒绝等本地降级不能绕过登录门禁。
    assert.equal(resolveCloudAuthenticationGateMode('local-only'), 'unavailable')
  })

  void test('only lets authenticated auxiliary windows open after the account is ready', () => {
    assert.equal(isCloudAccountAuthenticated('ready'), true)
    assert.equal(isCloudAccountAuthenticated('loading'), false)
    assert.equal(isCloudAccountAuthenticated('signed-out'), false)
    assert.equal(isCloudAccountAuthenticated('local-only'), false)
  })
})
