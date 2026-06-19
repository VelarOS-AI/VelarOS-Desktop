/**
 * @test-meta
 * title: Renderer IPC 权限准入
 * summary: 主进程 · 安全：验证默认 session 只对可信 renderer 放行 IPC 所需权限请求。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../../../main/security/RendererIpcAdmission'

test('renderer ipc admission denies external page permissions', () => {
  assert.equal(
    shouldAdmitRendererIpcPermission(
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

test('renderer ipc admission only grants allowlisted permissions to app renderer', () => {
  assert.equal(
    shouldAdmitRendererIpcPermission(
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
    shouldAdmitRendererIpcPermission(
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

test('renderer ipc admission trusts packaged file renderer origins', () => {
  assert.equal(
    shouldAdmitRendererIpcPermission({
      permission: 'clipboard-read',
      requestingUrl: 'file:///Applications/VelarOS.app/Contents/Resources/app.asar/renderer/index.html',
      embeddingOrigin: null,
      url: 'file:///Applications/VelarOS.app/Contents/Resources/app.asar/renderer/index.html',
    }),
    true
  )
})

test('trusted renderer ipc origins resolve from dev renderer url only', () => {
  assert.deepEqual(
    resolveTrustedRendererIpcOrigins({
      ELECTRON_RENDERER_URL: 'http://localhost:5173/app',
    }),
    ['http://localhost:5173']
  )

  assert.deepEqual(
    resolveTrustedRendererIpcOrigins({
      ELECTRON_RENDERER_URL: 'not a url',
    }),
    []
  )
})
