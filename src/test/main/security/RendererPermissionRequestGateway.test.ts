/**
 * @test-meta
 * title: Renderer 权限请求网关
 * summary: 主进程 · 安全：验证 defaultSession permission request handler 由单一网关派发。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import {
  RendererPermissionRequestGateway,
  type RendererPermissionRequestHandler,
} from '../../../main/security/RendererPermissionRequestGateway'

class FakeElectronSession {
  handler: RendererPermissionRequestHandler | null = null
  installCount = 0

  public setPermissionRequestHandler(handler: RendererPermissionRequestHandler): void {
    this.handler = handler
    this.installCount += 1
  }
}

const FakeWebContents = {} as Parameters<RendererPermissionRequestHandler>[0]
const FakePermissionDetails = {} as Parameters<RendererPermissionRequestHandler>[3]

test('RendererPermissionRequestGateway keeps one session handler while browser ownership is registered', () => {
  const electronSession = new FakeElectronSession()
  const gateway = new RendererPermissionRequestGateway()
  const calls: string[] = []

  gateway.install(electronSession)
  gateway.setRendererIpcPermissionRequestHandler((_webContents, permission, callback) => {
    calls.push(`renderer:${permission}`)
    callback(true)
  })

  let granted = false
  electronSession.handler?.(FakeWebContents, 'media', (value) => {
    granted = value
  }, FakePermissionDetails)
  assert.equal(granted, true)
  assert.deepEqual(calls, ['renderer:media'])

  const unregisterBrowser = gateway.setBrowserPermissionRequestHandler(
    (_webContents, permission, callback) => {
      calls.push(`browser:${permission}`)
      callback(false)
    }
  )

  electronSession.handler?.(FakeWebContents, 'media', (value) => {
    granted = value
  }, FakePermissionDetails)
  assert.equal(granted, false)
  assert.deepEqual(calls, ['renderer:media', 'browser:media'])
  assert.equal(electronSession.installCount, 1)

  unregisterBrowser()
  electronSession.handler?.(FakeWebContents, 'media', (value) => {
    granted = value
  }, FakePermissionDetails)
  assert.equal(granted, true)
  assert.deepEqual(calls, ['renderer:media', 'browser:media', 'renderer:media'])
})

test('defaultSession permission request handler writes stay inside the security gateway', () => {
  const root = process.cwd()
  const forbiddenWriters = [
    'src/main/bootstrap/ProcessEnvironment.ts',
    'packages/browser-runtime/src/BrowserSessionManager.ts',
  ]

  for (const relativePath of forbiddenWriters) {
    const source = readFileSync(resolve(root, relativePath), 'utf8')
    assert.equal(
      source.includes('.setPermissionRequestHandler('),
      false,
      `${relativePath} must register through RendererPermissionRequestGateway instead of writing the Electron session handler directly.`
    )
  }
})
