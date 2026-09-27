// 用途：验证正式安装包只能在目标平台和架构的原生宿主上构建。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { assertNativePackageHost } from '../../../scripts/build/assertNativePackageHost.mjs'

describe('native package host guard', () => {
  test('accepts the configured native host and architecture', () => {
    assert.equal(
      assertNativePackageHost('darwin', { platform: 'darwin', arch: 'arm64' }),
      'darwin-arm64'
    )
    assert.equal(assertNativePackageHost('win32', { platform: 'win32', arch: 'x64' }), 'win32-x64')
    assert.equal(assertNativePackageHost('linux', { platform: 'linux', arch: 'x64' }), 'linux-x64')
  })

  test('rejects cross-platform and wrong-architecture packaging', () => {
    assert.throws(
      () => assertNativePackageHost('win32', { platform: 'darwin', arch: 'arm64' }),
      /拒绝在 darwin-arm64/
    )
    assert.throws(
      () => assertNativePackageHost('darwin', { platform: 'darwin', arch: 'x64' }),
      /拒绝在 darwin-x64/
    )
  })
})
