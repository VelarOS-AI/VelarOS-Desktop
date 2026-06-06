/**
 * @test-meta
 * title: 默认 Electron Session 权限策略
 * summary: 主进程 · 安全：验证默认 session 不再对外部页面无条件放行权限请求。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveDefaultSessionTrustedOrigins,
  shouldAllowDefaultSessionPermission,
} from '../../../main/security/DefaultSessionPermissionPolicy'

test('default session permission policy denies external page permissions', () => {
  assert.equal(
    shouldAllowDefaultSessionPermission(
      {
        permission: 'media',
        requestingUrl: 'https://example.com/voice',
        embeddingOrigin: 'https://example.com',
        url: 'https://example.com/voice',
      },
      { trustedOrigins: ['http://localhost:5173'] }
    ),
    false
  )
})

test('default session permission policy only grants allowlisted permissions to app renderer', () => {
  assert.equal(
    shouldAllowDefaultSessionPermission(
      {
        permission: 'media',
        requestingUrl: 'http://localhost:5173/#/chat',
        embeddingOrigin: 'http://localhost:5173',
        url: 'http://localhost:5173/#/chat',
      },
      { trustedOrigins: ['http://localhost:5173'] }
    ),
    true
  )

  assert.equal(
    shouldAllowDefaultSessionPermission(
      {
        permission: 'geolocation',
        requestingUrl: 'http://localhost:5173/#/chat',
        embeddingOrigin: 'http://localhost:5173',
        url: 'http://localhost:5173/#/chat',
      },
      { trustedOrigins: ['http://localhost:5173'] }
    ),
    false
  )
})

test('default session permission policy trusts packaged file renderer origins', () => {
  assert.equal(
    shouldAllowDefaultSessionPermission({
      permission: 'clipboard-read',
      requestingUrl: 'file:///Applications/VelarOS.app/Contents/Resources/app.asar/renderer/index.html',
      embeddingOrigin: null,
      url: 'file:///Applications/VelarOS.app/Contents/Resources/app.asar/renderer/index.html',
    }),
    true
  )
})

test('default session trusted origins resolve from dev renderer url only', () => {
  assert.deepEqual(
    resolveDefaultSessionTrustedOrigins({
      ELECTRON_RENDERER_URL: 'http://localhost:5173/app',
    }),
    ['http://localhost:5173']
  )

  assert.deepEqual(
    resolveDefaultSessionTrustedOrigins({
      ELECTRON_RENDERER_URL: 'not a url',
    }),
    []
  )
})
